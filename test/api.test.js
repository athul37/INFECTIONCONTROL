'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { openDb } = require('../server/db');
const { ensureAdmin, hashPassword } = require('../server/auth');
const { Notifier } = require('../server/notify');
const { createApp, drugMatches } = require('../server/app');
const { runChecks } = require('../server/scheduler');
const { localDate, addDays } = require('../server/util');

let server; let base; let db; let notifier; let dir;
const quiet = { error() {}, warn() {} };

class Client {
  constructor() { this.cookie = ''; }
  async req(method, url, body, raw) {
    const headers = { cookie: this.cookie };
    let payload;
    if (raw) payload = body;
    else if (body !== undefined) { headers['content-type'] = 'application/json'; payload = JSON.stringify(body); }
    const res = await fetch(base + url, { method, headers, body: payload });
    const sc = res.headers.get('set-cookie');
    if (sc) this.cookie = sc.split(';')[0];
    const data = res.headers.get('content-type')?.includes('json') ? await res.json() : await res.text();
    return { status: res.status, data };
  }
  login(username, password) { return this.req('POST', '/api/login', { username, password }); }
}

before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ic-test-'));
  db = openDb(dir);
  ensureAdmin(db, 'admin-pass-123');
  notifier = new Notifier(db, { log: quiet });
  const app = createApp({ db, notifier, dataDir: dir });
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => { server.close(); fs.rmSync(dir, { recursive: true, force: true }); });

const admin = new Client();
const nurse = new Client();
const lab = new Client();
const doc = new Client();
let patientId; let sampleId;

test('auth: rejects bad login, accepts admin, protects API', async () => {
  assert.equal((await admin.login('admin', 'nope')).status, 401);
  assert.equal((await new Client().req('GET', '/api/patients')).status, 401);
  const r = await admin.login('admin', 'admin-pass-123');
  assert.equal(r.status, 200);
  assert.equal(r.data.role, 'admin');
});

test('admin creates staff with roles', async () => {
  for (const [u, role] of [['nina', 'nurse'], ['leo', 'lab'], ['dev', 'doctor']]) {
    const r = await admin.req('POST', '/api/users', { username: u, name: u.toUpperCase(), role, password: 'password123' });
    assert.equal(r.status, 201, JSON.stringify(r.data));
  }
  assert.equal((await nurse.login('nina', 'password123')).status, 200);
  assert.equal((await lab.login('leo', 'password123')).status, 200);
  assert.equal((await doc.login('dev', 'password123')).status, 200);
  assert.equal((await nurse.req('GET', '/api/users')).status, 403);
});

test('patient with surgery date gets SSI follow-ups scheduled', async () => {
  const surgery = addDays(localDate(), -3);
  const r = await nurse.req('POST', '/api/patients', {
    mrn: 'MRN001', name: 'Test Patient', age: 60, sex: 'F', ward: 'Ortho', bed: '12',
    procedure_name: 'Total knee replacement', surgery_date: surgery, implant: true,
  });
  assert.equal(r.status, 201);
  patientId = r.data.id;
  const p = (await nurse.req('GET', `/api/patients/${patientId}`)).data;
  assert.equal(p.pod, 3);
  assert.deepEqual(p.followups.map((f) => f.due_date),
    [3, 7, 14, 30, 90].map((d) => addDays(surgery, d)));
  assert.equal((await nurse.req('POST', '/api/patients', { mrn: 'MRN001', name: 'Dup' })).status, 409);
});

test('sample collection sends an instant notification', async () => {
  const r = await nurse.req('POST', '/api/samples', {
    patient_id: patientId, sample_type: 'Pus swab', source_site: 'Left knee wound', location: 'Ortho ward',
  });
  assert.equal(r.status, 201);
  sampleId = r.data.id;
  const n = (await lab.req('GET', '/api/notifications')).data;
  assert.ok(n.unread >= 1);
  assert.match(n.items[0].title, /Sample collected: Pus swab – Left knee wound/);
  assert.match(n.items[0].body, /Ortho ward/);
});

test('only doctors/ICN start antibiotics; review is scheduled', async () => {
  assert.equal((await nurse.req('POST', '/api/antibiotics', { patient_id: patientId, drug: 'Ceftriaxone', indication: 'empirical' })).status, 403);
  const r = await doc.req('POST', '/api/antibiotics', { patient_id: patientId, drug: 'Ceftriaxone', dose: '1 g', route: 'IV', frequency: 'OD', indication: 'empirical', planned_days: 5 });
  assert.equal(r.status, 201);
  const a = db.prepare('SELECT * FROM antibiotics WHERE id = ?').get(r.data.id);
  const hours = (new Date(a.next_review_at) - new Date(a.start_at)) / 3600e3;
  assert.equal(hours, 48);
});

test('lab report: culture-ready, MDRO and resistance alerts fire', async () => {
  assert.equal((await nurse.req('POST', `/api/samples/${sampleId}/report`, { result: 'no_growth' })).status, 403);
  assert.equal((await lab.req('POST', `/api/samples/${sampleId}/receive`, { lab_no: 'L-77' })).status, 200);
  const r = await lab.req('POST', `/api/samples/${sampleId}/report`, {
    result: 'growth', organism: 'Escherichia coli', colony_count: 'heavy', mdro: 'ESBL',
    sensitivity: [{ antibiotic: 'Ceftriaxone', result: 'R' }, { antibiotic: 'Meropenem', result: 'S' }, { antibiotic: '', result: 'S' }],
  });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const items = (await doc.req('GET', '/api/notifications')).data.items;
  const types = items.map((i) => i.type);
  assert.ok(types.includes('culture_ready'));
  assert.ok(types.includes('mdro_alert'));
  assert.ok(types.includes('resistance_mismatch'));
  const p = (await doc.req('GET', `/api/patients/${patientId}`)).data;
  assert.equal(p.isolation, 'Contact precautions (ESBL)');
  assert.equal(p.samples[0].sensitivity.length, 2);
  assert.ok(p.followups.some((f) => f.type === 'culture_review'));
});

test('role targeting: nurse does not see doctor-only alerts', async () => {
  const items = (await nurse.req('GET', '/api/notifications')).data.items;
  assert.ok(!items.some((i) => i.type === 'resistance_mismatch'));
  assert.ok(items.some((i) => i.type === 'mdro_alert'));
});

test('photo upload, wound alert, protected file access', async () => {
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  const fd = new FormData();
  fd.append('patient_id', String(patientId));
  fd.append('category', 'wound');
  fd.append('wound_status', 'ssi_suspected');
  fd.append('photos', new Blob([png], { type: 'image/png' }), 'w.png');
  const r = await nurse.req('POST', '/api/photos', fd, true);
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const id = r.data.ids[0];
  const file = await fetch(`${base}/api/photos/${id}/file`, { headers: { cookie: nurse.cookie } });
  assert.equal(file.status, 200);
  assert.equal(file.headers.get('content-type'), 'image/png');
  assert.equal((await fetch(`${base}/api/photos/${id}/file`)).status, 401);
  const items = (await doc.req('GET', '/api/notifications')).data.items;
  assert.ok(items.some((i) => i.type === 'wound_alert'));
  const bad = new FormData();
  bad.append('patient_id', String(patientId)); bad.append('category', 'wound');
  bad.append('photos', new Blob(['hello'], { type: 'text/plain' }), 'x.txt');
  assert.equal((await nurse.req('POST', '/api/photos', bad, true)).status, 400);
});

test('scheduler raises reminders once (dedupe)', async () => {
  const later = new Date(Date.now() + 49 * 3600e3);
  const before = db.prepare('SELECT COUNT(*) n FROM notifications').get().n;
  runChecks(db, notifier, later);
  const mid = db.prepare('SELECT COUNT(*) n FROM notifications').get().n;
  runChecks(db, notifier, later);
  const afterN = db.prepare('SELECT COUNT(*) n FROM notifications').get().n;
  assert.ok(mid > before);
  assert.equal(afterN, mid);
  const types = db.prepare('SELECT DISTINCT type FROM notifications').all().map((r) => r.type);
  assert.ok(types.includes('antibiotic_review'));
  assert.ok(types.includes('followup'));
});

test('antibiotic review and stop; follow-up completion with SSI', async () => {
  const a = db.prepare("SELECT id FROM antibiotics WHERE status = 'active'").get();
  assert.equal((await doc.req('POST', `/api/antibiotics/${a.id}/review`, { decision: 'de_escalate', notes: 'ESBL – switch to meropenem' })).status, 200);
  assert.equal(db.prepare('SELECT status FROM antibiotics WHERE id = ?').get(a.id).status, 'stopped');
  const f = db.prepare("SELECT id FROM followups WHERE patient_id = ? AND type = 'wound_check' AND status = 'pending'").get(patientId);
  assert.equal((await nurse.req('POST', `/api/followups/${f.id}/complete`, { outcome: 'Purulent discharge', ssi_detected: true })).status, 200);
  const rep = (await doc.req('GET', '/api/reports/summary')).data;
  assert.equal(rep.ssi.ssi, 1);
  assert.equal(rep.ssi.surgeries, 1);
  assert.equal(rep.antibiotics.dot[0].drug, 'Ceftriaxone');
});

test('dashboard and CSV export', async () => {
  const d = (await nurse.req('GET', '/api/dashboard')).data;
  assert.equal(d.counts.admitted, 1);
  assert.equal(d.recent_reports.length, 1);
  const csv = await doc.req('GET', '/api/export/samples.csv');
  assert.equal(csv.status, 200);
  assert.match(csv.data, /Escherichia coli/);
  assert.equal((await nurse.req('GET', '/api/export/samples.csv')).status, 403);
});

test('drug name matching', () => {
  assert.ok(drugMatches('Piperacillin-tazobactam', 'piperacillin tazobactam'));
  assert.ok(drugMatches('Ceftriaxone', 'Inj. Ceftriaxone'));
  assert.ok(!drugMatches('Ceftriaxone', 'Ceftazidime'));
  assert.ok(hashPassword('x').startsWith('scrypt$'));
});
