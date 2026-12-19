// Integration tests against a Supabase project with supabase/setup.sql applied.
// Run against a LOCAL Supabase only – the tests delete all data first:
//   npx supabase start
//   SUPABASE_URL=http://127.0.0.1:54321 SUPABASE_PUBLISHABLE_KEY=... SUPABASE_SECRET_KEY=... npm test
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { createClient } from '@supabase/supabase-js';

const URL = process.env.SUPABASE_URL;
const PUB = process.env.SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_ANON_KEY;
const SECRET = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
const LOCAL = /^http:\/\/(127\.0\.0\.1|localhost)/.test(URL || '');
const skip = !URL || !PUB || !SECRET || !LOCAL ? 'set SUPABASE_URL (local), SUPABASE_PUBLISHABLE_KEY and SUPABASE_SECRET_KEY' : false;

const opts = { auth: { persistSession: false, autoRefreshToken: false } };
const svc = !skip && createClient(URL, SECRET, opts);
const ok = ({ data, error }) => { if (error) throw new Error(error.message); return data; };
const day = (offset) => { const d = new Date(Date.now() + offset * 864e5); return d.toISOString().slice(0, 10); };

async function signIn(email, password = 'password-123') {
  const c = createClient(URL, PUB, opts);
  ok(await c.auth.signInWithPassword({ email, password }));
  return c;
}
async function staff(name, role) {
  const email = `${name}@test.local`;
  const u = ok(await svc.auth.admin.createUser({ email, password: 'password-123', email_confirm: true, user_metadata: { name } })).user;
  if (role) ok(await svc.from('profiles').update({ role }).eq('id', u.id));
  return { id: u.id, c: await signIn(email) };
}
const titles = async (c) => ok(await c.rpc('my_notifications', { lim: 100 })).items.map((n) => n.type);

let admin, nurse, lab, doc, pending, patientId, sampleId, abxId;

before(async () => {
  if (skip) return;
  // wipe everything (local test database only)
  ok(await svc.from('notifications').delete().gte('id', 0));
  ok(await svc.from('patients').delete().gte('id', 0));
  ok(await svc.from('audit_log').delete().gte('id', 0));
  const { data } = await svc.auth.admin.listUsers({ perPage: 1000 });
  for (const u of data.users) ok(await svc.auth.admin.deleteUser(u.id));
  ok(await svc.from('app_settings').update({ timezone: 'UTC', site_url: null }).eq('id', 1));
  const files = ok(await svc.storage.from('photos').list('', { limit: 1000 }));
  for (const f of files) {
    const inner = ok(await svc.storage.from('photos').list(f.name, { limit: 1000 }));
    if (inner.length) ok(await svc.storage.from('photos').remove(inner.map((x) => `${f.name}/${x.name}`)));
  }
});

test('first account becomes admin; later sign-ups wait for approval', { skip }, async () => {
  admin = await staff('admin');
  const me = ok(await admin.c.from('profiles').select('role').eq('id', admin.id).single());
  assert.equal(me.role, 'admin');

  const anon = createClient(URL, PUB, opts);
  const s = ok(await anon.auth.signUp({ email: 'newbie@test.local', password: 'password-123', options: { data: { name: 'Newbie' } } }));
  assert.ok(s.session, 'email confirmation must be off');
  pending = anon;
  const p = ok(await pending.from('profiles').select('*'));
  assert.equal(p.length, 1, 'pending user sees only own profile');
  assert.equal(p[0].role, 'pending');
  assert.ok((await titles(admin.c)).includes('staff_signup'));
});

test('staff accounts with roles', { skip }, async () => {
  nurse = await staff('nina', 'nurse');
  lab = await staff('leo', 'lab');
  doc = await staff('dev', 'doctor');
  // a nurse cannot promote herself
  const r = ok(await nurse.c.from('profiles').update({ role: 'admin' }).eq('id', nurse.id).select());
  assert.equal(r.length, 0);
  // the last admin cannot be demoted
  const { error } = await admin.c.from('profiles').update({ role: 'nurse' }).eq('id', admin.id);
  assert.match(error.message, /at least one active admin/);
});

test('settings: admin sets time zone, bad zones rejected, others cannot edit', { skip }, async () => {
  ok(await admin.c.from('app_settings').update({ timezone: 'Asia/Kolkata' }).eq('id', 1));
  const { error } = await admin.c.from('app_settings').update({ timezone: 'Mars/Base' }).eq('id', 1);
  assert.ok(error);
  const r = ok(await nurse.c.from('app_settings').update({ timezone: 'UTC' }).eq('id', 1).select());
  assert.equal(r.length, 0);
});

test('pending users see no patient data', { skip }, async () => {
  assert.equal(ok(await pending.from('patients').select('*')).length, 0);
  const { error } = await pending.from('patients').insert({ mrn: 'X', name: 'X' });
  assert.ok(error);
});

test('patient with surgery date gets SSI follow-ups', { skip }, async () => {
  const surgery = day(-3);
  const p = ok(await nurse.c.from('patients').insert({
    mrn: 'MRN001', name: 'Test Patient', age: 60, sex: 'F', ward: 'Ortho', bed: '12',
    procedure_name: 'Total knee replacement', surgery_date: surgery, implant: true,
  }).select().single());
  patientId = p.id;
  assert.equal(p.created_by, nurse.id);
  const f = ok(await nurse.c.from('followups').select('due_date').eq('patient_id', patientId).order('due_date'));
  assert.equal(f.length, 5);
  const { error } = await nurse.c.from('patients').insert({ mrn: 'MRN001', name: 'Dup' });
  assert.match(error.message, /duplicate|unique/i);
});

test('sample collection notifies instantly (live) with site and location', { skip }, async () => {
  const got = new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('no realtime event')), 15000);
    const ch = lab.c.channel('t1').on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'notifications' }, (e) => {
      if (e.new.type === 'sample_collected') { clearTimeout(t); lab.c.removeChannel(ch); resolve(e.new); }
    }).subscribe(async (status) => {
      if (status !== 'SUBSCRIBED') return;
      const s = ok(await nurse.c.from('samples').insert({
        patient_id: patientId, sample_type: 'Pus swab', source_site: 'Left knee wound', location: 'Ortho ward',
      }).select().single());
      sampleId = s.id;
    });
  });
  const n = await got;
  assert.match(n.title, /Sample collected: Pus swab – Left knee wound/);
  assert.match(n.body, /Ortho ward/);
  assert.match(n.body, /by nina/);
  const s = ok(await lab.c.from('samples').select('*').eq('id', sampleId).single());
  assert.equal(s.collected_by, nurse.id);
  assert.equal(s.status, 'collected');
});

test('only doctors / ICN start antibiotics; review time set automatically', { skip }, async () => {
  const { error } = await nurse.c.from('antibiotics').insert({ patient_id: patientId, drug: 'Ceftriaxone', indication: 'empirical' });
  assert.ok(error);
  const a = ok(await doc.c.from('antibiotics').insert({
    patient_id: patientId, drug: 'Ceftriaxone', dose: '1 g', route: 'IV', frequency: 'OD', indication: 'empirical', planned_days: 5,
  }).select().single());
  abxId = a.id;
  assert.equal((new Date(a.next_review_at) - new Date(a.start_at)) / 36e5, 48);
  assert.equal(a.prescribed_by, 'dev');
});

test('only the lab reports; report fires culture, MDRO and resistance alerts', { skip }, async () => {
  const blocked = ok(await nurse.c.from('samples').update({ status: 'reported', result: 'no_growth' }).eq('id', sampleId).select());
  assert.equal(blocked.length, 0);
  ok(await lab.c.from('samples').update({ status: 'in_lab', lab_no: 'L-77' }).eq('id', sampleId));
  const { error } = await lab.c.from('samples').update({ status: 'reported', result: 'growth' }).eq('id', sampleId);
  assert.match(error.message, /organism/);
  ok(await lab.c.from('samples').update({
    status: 'reported', result: 'growth', organism: 'Escherichia coli', colony_count: 'heavy', mdro: 'ESBL',
    sensitivity: [{ antibiotic: 'Ceftriaxone', result: 'R' }, { antibiotic: 'Meropenem', result: 'S' }],
  }).eq('id', sampleId));
  const s = ok(await doc.c.from('samples').select('*').eq('id', sampleId).single());
  assert.equal(s.reported_by, lab.id);
  assert.ok(s.received_at);
  const types = await titles(doc.c);
  for (const t of ['culture_ready', 'mdro_alert', 'resistance_mismatch']) assert.ok(types.includes(t), t);
  const p = ok(await doc.c.from('patients').select('isolation').eq('id', patientId).single());
  assert.equal(p.isolation, 'Contact precautions (ESBL)');
  const f = ok(await doc.c.from('followups').select('type').eq('patient_id', patientId).eq('type', 'culture_review'));
  assert.equal(f.length, 1);
});

test('alerts are targeted by role', { skip }, async () => {
  const types = await titles(nurse.c);
  assert.ok(!types.includes('resistance_mismatch'));
  assert.ok(types.includes('mdro_alert'));
  assert.ok(!types.includes('staff_signup'));
});

test('photos: private storage, wound alert, pending users blocked', { skip }, async () => {
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  const path = `${patientId}/test.png`;
  ok(await nurse.c.storage.from('photos').upload(path, png, { contentType: 'image/png' }));
  ok(await nurse.c.from('photos').insert({ patient_id: patientId, category: 'wound', wound_status: 'ssi_suspected', path, thumb_path: path }));
  assert.ok((await titles(doc.c)).includes('wound_alert'));
  const url = ok(await doc.c.storage.from('photos').createSignedUrl(path, 60)).signedUrl;
  assert.equal((await fetch(url)).status, 200);
  const { error } = await pending.storage.from('photos').download(path);
  assert.ok(error, 'pending user must not download photos');
  const bad = await nurse.c.storage.from('photos').upload(`${patientId}/x.txt`, Buffer.from('hi'), { contentType: 'text/plain' });
  assert.ok(bad.error, 'non-images refused');
});

test('reminders fire once (dedupe)', { skip }, async () => {
  ok(await svc.from('antibiotics').update({ next_review_at: new Date(Date.now() - 60e3).toISOString() }).eq('id', abxId));
  ok(await svc.rpc('run_reminders'));
  const { count: n1 } = await svc.from('notifications').select('id', { count: 'exact', head: true }).eq('type', 'antibiotic_review');
  ok(await svc.rpc('run_reminders'));
  const { count: n2 } = await svc.from('notifications').select('id', { count: 'exact', head: true }).eq('type', 'antibiotic_review');
  assert.equal(n1, 1);
  assert.equal(n2, 1);
  // the app cannot trigger reminders itself
  const { error } = await nurse.c.rpc('run_reminders');
  assert.ok(error);
});

test('antibiotic review stops the course; SSI follow-up recorded and reported', { skip }, async () => {
  ok(await doc.c.from('antibiotic_reviews').insert({ antibiotic_id: abxId, decision: 'de_escalate', notes: 'ESBL – switch to meropenem' }));
  const a = ok(await doc.c.from('antibiotics').select('*').eq('id', abxId).single());
  assert.equal(a.status, 'stopped');
  assert.match(a.stop_reason, /de-escalate: ESBL/);
  const { error } = await doc.c.from('antibiotic_reviews').insert({ antibiotic_id: abxId, decision: 'continue' });
  assert.match(error.message, /already stopped/);

  const f = ok(await nurse.c.from('followups').select('id').eq('patient_id', patientId).eq('type', 'wound_check').eq('status', 'pending').limit(1).single());
  ok(await nurse.c.from('followups').update({ status: 'done', outcome: 'Purulent discharge', ssi_detected: true }).eq('id', f.id));
  const done = ok(await nurse.c.from('followups').select('*').eq('id', f.id).single());
  assert.equal(done.done_by, nurse.id);
  assert.ok((await titles(doc.c)).includes('ssi_detected'));

  const rep = ok(await doc.c.rpc('report_summary', {}));
  assert.equal(rep.ssi.ssi, 1);
  assert.equal(rep.ssi.surgeries, 1);
  assert.equal(rep.antibiotics.dot[0].drug, 'Ceftriaxone');
  assert.equal(rep.cultures.mdro[0].mdro, 'ESBL');
  const { error: e2 } = await nurse.c.rpc('report_summary', {});
  assert.match(e2.message, /Only doctors/);
});

test('dashboard, read marks and audit trail', { skip }, async () => {
  const d = ok(await nurse.c.rpc('dashboard'));
  assert.equal(d.counts.admitted, 1);
  assert.equal(d.recent_reports.length, 1);
  const before = ok(await nurse.c.rpc('my_notifications', { lim: 50 }));
  assert.ok(before.unread > 0);
  ok(await nurse.c.rpc('mark_all_read'));
  assert.equal(ok(await nurse.c.rpc('my_notifications', { lim: 50 })).unread, 0);
  assert.ok(ok(await lab.c.rpc('my_notifications', { lim: 50 })).unread > 0, 'read marks are per user');
  assert.equal(ok(await nurse.c.from('audit_log').select('*')).length, 0);
  assert.ok(ok(await admin.c.from('audit_log').select('*')).length > 5);
});

test('push subscriptions are private to each user', { skip }, async () => {
  ok(await nurse.c.from('push_subscriptions').insert({ endpoint: 'https://push.example/abc', keys: { p256dh: 'x', auth: 'y' } }));
  assert.equal(ok(await doc.c.from('push_subscriptions').select('*')).length, 0);
  assert.equal(ok(await nurse.c.from('push_subscriptions').select('*')).length, 1);
  const { error } = await pending.from('push_subscriptions').insert({ endpoint: 'https://push.example/p', keys: {} });
  assert.ok(error);
});
