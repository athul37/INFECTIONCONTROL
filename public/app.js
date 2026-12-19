// Infection Control – single-page frontend (no build step).
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const html = (strings, ...vals) => strings.reduce((out, s, i) => out + s + (i < vals.length ? renderVal(vals[i]) : ''), '');
const raw = (s) => ({ __raw: s });
function renderVal(v) {
  if (v == null || v === false) return '';
  if (Array.isArray(v)) return v.map(renderVal).join('');
  if (typeof v === 'object' && '__raw' in v) return v.__raw;
  return esc(v);
}
// Wrap pre-rendered HTML so it is not escaped again
const R = (strings, ...vals) => raw(html(strings, ...vals));

// ---------- reference lists ----------
const SAMPLE_TYPES = ['Blood culture', 'Urine', 'Pus swab', 'Wound swab', 'Tissue', 'Bone', 'Sputum', 'Endotracheal aspirate', 'BAL',
  'CSF', 'Pleural fluid', 'Ascitic fluid', 'Synovial fluid', 'Catheter tip', 'Implant / prosthesis', 'Drain fluid', 'Stool',
  'Throat swab', 'Nasal swab (MRSA screen)', 'Rectal swab (CRE screen)', 'Environmental swab'];
const ORGANISMS = ['Staphylococcus aureus', 'MRSA', 'Coagulase-negative Staphylococcus', 'Enterococcus faecalis', 'Enterococcus faecium',
  'Streptococcus pyogenes', 'Escherichia coli', 'Klebsiella pneumoniae', 'Pseudomonas aeruginosa', 'Acinetobacter baumannii',
  'Enterobacter cloacae', 'Proteus mirabilis', 'Citrobacter spp.', 'Serratia marcescens', 'Candida albicans', 'Candida auris',
  'Non-albicans Candida', 'Clostridioides difficile'];
const MDROS = ['MRSA', 'VRE', 'ESBL', 'CRE', 'CRAB', 'CRPA', 'Candida auris', 'C. difficile', 'Other MDRO'];
const ANTIBIOTICS = ['Amikacin', 'Amoxicillin-clavulanate', 'Ampicillin', 'Ampicillin-sulbactam', 'Azithromycin', 'Aztreonam', 'Cefazolin',
  'Cefepime', 'Cefoperazone-sulbactam', 'Cefotaxime', 'Cefoxitin', 'Ceftazidime', 'Ceftazidime-avibactam', 'Ceftriaxone', 'Cefuroxime',
  'Ciprofloxacin', 'Clindamycin', 'Colistin', 'Co-trimoxazole', 'Daptomycin', 'Doxycycline', 'Ertapenem', 'Erythromycin', 'Fluconazole',
  'Fosfomycin', 'Gentamicin', 'Imipenem', 'Levofloxacin', 'Linezolid', 'Meropenem', 'Metronidazole', 'Minocycline', 'Nitrofurantoin',
  'Oxacillin', 'Penicillin', 'Piperacillin-tazobactam', 'Polymyxin B', 'Rifampicin', 'Teicoplanin', 'Tigecycline', 'Vancomycin'];
const PANELS = {
  'Gram-negative': ['Ampicillin', 'Amoxicillin-clavulanate', 'Cefuroxime', 'Ceftriaxone', 'Ceftazidime', 'Cefepime', 'Piperacillin-tazobactam',
    'Cefoperazone-sulbactam', 'Ertapenem', 'Imipenem', 'Meropenem', 'Amikacin', 'Gentamicin', 'Ciprofloxacin', 'Levofloxacin',
    'Co-trimoxazole', 'Colistin', 'Tigecycline'],
  'Gram-positive': ['Penicillin', 'Oxacillin', 'Cefoxitin', 'Erythromycin', 'Clindamycin', 'Gentamicin', 'Ciprofloxacin', 'Co-trimoxazole',
    'Doxycycline', 'Vancomycin', 'Teicoplanin', 'Linezolid', 'Daptomycin', 'Rifampicin'],
  Urine: ['Ampicillin', 'Amoxicillin-clavulanate', 'Cefuroxime', 'Ceftriaxone', 'Nitrofurantoin', 'Fosfomycin', 'Co-trimoxazole',
    'Ciprofloxacin', 'Gentamicin', 'Amikacin', 'Piperacillin-tazobactam', 'Meropenem'],
};
const ROLE_LABEL = { admin: 'Admin', icn: 'Infection control', doctor: 'Doctor', nurse: 'Nurse', lab: 'Microbiology lab' };
const WOUND = { healthy: ['Healthy', 'green'], erythema: ['Erythema', 'amber'], discharge: ['Discharge', 'red'], dehiscence: ['Dehiscence', 'red'], ssi_suspected: ['SSI suspected', 'red'] };
const PHOTO_CAT = { pre_op: 'Pre-op', intra_op: 'Intra-op', wound: 'Wound healing' };
const RESULT = { no_growth: ['No growth', 'green'], growth: ['Growth', 'red'], contaminant: ['Contaminant', 'amber'], mixed: ['Mixed growth', 'amber'] };
const SAMPLE_STATUS = { collected: ['Collected', 'amber'], in_lab: ['In lab', 'teal'], reported: ['Reported', 'green'] };
const DECISION = { continue: 'Continue', de_escalate: 'De-escalate', escalate: 'Escalate', iv_to_oral: 'IV → oral', stop: 'Stop' };

// ---------- helpers ----------
const state = { me: null, unread: 0, es: null };

async function api(method, url, body) {
  const opts = { method, headers: {} };
  if (body instanceof FormData) opts.body = body;
  else if (body !== undefined) { opts.headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(body); }
  const res = await fetch(url, opts);
  if (res.status === 401 && url !== '/api/login') { state.me = null; go('#/login'); throw new Error('Please sign in'); }
  const data = res.headers.get('content-type')?.includes('json') ? await res.json() : null;
  if (!res.ok) throw new Error(data?.error || `Request failed (${res.status})`);
  return data;
}
const get = (u) => api('GET', u);
const post = (u, b = {}) => api('POST', u, b);

const pad = (n) => String(n).padStart(2, '0');
const today = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const nowLocalInput = () => { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 16); };
const fmt = (iso) => iso ? new Date(iso).toLocaleString(undefined, { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';
const fmtDate = (d) => d ? new Date(d.length === 10 ? d + 'T00:00' : d).toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: 'numeric' }) : '';
const ago = (iso) => {
  const s = (Date.now() - new Date(iso)) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return fmt(iso);
};
const tag = (label, color = '') => R`<span class="tag ${color}">${label}</span>`;
const can = (...roles) => state.me && (state.me.role === 'admin' || roles.includes(state.me.role));
const datalist = (id, items) => R`<datalist id="${id}">${items.map((i) => R`<option value="${i}">`)}</datalist>`;
const options = (items, selected) => items.map(([v, l]) => R`<option value="${v}" ${v === selected ? 'selected' : ''}>${l}</option>`);

function toast(title, body = '', { priority, link, error } = {}) {
  const el = document.createElement('div');
  el.className = `toast ${priority === 'high' ? 'high' : ''} ${error ? 'error' : ''}`;
  el.innerHTML = html`<div class="t">${title}</div>${body ? R`<div class="b">${body}</div>` : ''}`;
  el.onclick = () => { if (link) go(link); el.remove(); };
  $('#toasts').prepend(el);
  const max = window.innerWidth <= 800 ? 2 : 4;
  $$('#toasts .toast').slice(max).forEach((t) => t.remove());
  setTimeout(() => el.remove(), priority === 'high' ? 15000 : 7000);
}
const fail = (err) => toast(err.message || String(err), '', { error: true });

function go(hash) { if (location.hash === hash) render(); else location.hash = hash; }

function openModal(content, onReady) {
  const dlg = $('#modal');
  $('#modal-body').innerHTML = content;
  dlg.showModal();
  $$('[data-close]', dlg).forEach((b) => { b.onclick = (e) => { e.preventDefault(); dlg.close(); }; });
  onReady?.(dlg);
  return dlg;
}
const closeModal = () => $('#modal').close();

/** Bind a form inside the modal: collects fields, calls submit(data), shows errors inline. */
function bindForm(form, submit) {
  form.onsubmit = async (e) => {
    e.preventDefault();
    const btn = $('button[type=submit]', form);
    const errEl = $('.error', form);
    btn.disabled = true;
    if (errEl) errEl.textContent = '';
    try {
      const fd = new FormData(form);
      const data = {};
      for (const [k, v] of fd.entries()) if (!(v instanceof File)) data[k] = v;
      $$('input[type=checkbox]', form).forEach((c) => { data[c.name] = c.checked; });
      await submit(data, fd);
    } catch (err) {
      if (errEl) errEl.textContent = err.message; else fail(err);
    } finally { btn.disabled = false; }
  };
}

/** Shrink camera photos before upload (keeps uploads quick on ward Wi-Fi). Falls back to the original file. */
async function shrinkImage(file, max = 2000) {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type)) return file;
  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, max / Math.max(bmp.width, bmp.height));
    if (scale === 1 && file.size < 1.5e6) return file;
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * scale); c.height = Math.round(bmp.height * scale);
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.85));
    return blob ? new File([blob], file.name.replace(/\.\w+$/, '') + '.jpg', { type: 'image/jpeg' }) : file;
  } catch { return file; }
}

// ---------- live notifications ----------
function connectEvents() {
  state.es?.close();
  const es = new EventSource('/api/events');
  es.addEventListener('notification', (e) => {
    const n = JSON.parse(e.data);
    state.unread++;
    updateBadge();
    toast(n.title, n.body, { priority: n.priority, link: n.link });
    if (n.priority === 'high') beep();
    if (document.hidden && window.Notification?.permission === 'granted' && !state.pushOn) {
      new Notification(n.title, { body: n.body || '', icon: '/icons/icon-192.png', tag: `ic-${n.id}` });
    }
    if (['#/', '#/notifications', ''].includes(location.hash) || location.hash.startsWith('#/patients/') || location.hash.startsWith('#/samples')) render();
  });
  state.es = es;
}
function beep() {
  try {
    const ctx = new AudioContext(); const o = ctx.createOscillator(); const g = ctx.createGain();
    o.frequency.value = 880; g.gain.value = 0.05; o.connect(g).connect(ctx.destination); o.start(); o.stop(ctx.currentTime + 0.18);
  } catch { /* audio not allowed */ }
}
function updateBadge() {
  $$('.js-unread').forEach((b) => { b.textContent = state.unread; b.classList.toggle('hidden', !state.unread); });
  document.title = state.unread ? `(${state.unread}) Infection Control` : 'Infection Control';
}
async function refreshUnread() {
  try { state.unread = (await get('/api/notifications?limit=1')).unread; updateBadge(); } catch { /* ignore */ }
}

async function pushStatus() {
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) return 'unsupported';
  const reg = await navigator.serviceWorker.getRegistration();
  const sub = await reg?.pushManager.getSubscription();
  state.pushOn = !!sub;
  return sub ? 'on' : window.Notification?.permission === 'denied' ? 'blocked' : 'off';
}
async function enablePush() {
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
    throw new Error('This browser does not support push notifications. On iPhone, add the app to the Home Screen first (Share → Add to Home Screen).');
  }
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') throw new Error('Notifications were not allowed. Enable them in the browser settings for this site.');
  const reg = await navigator.serviceWorker.register('/sw.js');
  await navigator.serviceWorker.ready;
  const { publicKey } = await get('/api/push/key');
  const key = Uint8Array.from(atob(publicKey.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - publicKey.length % 4) % 4)), (c) => c.charCodeAt(0));
  const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  await post('/api/push/subscribe', sub.toJSON());
  state.pushOn = true;
}
async function disablePush() {
  const reg = await navigator.serviceWorker.getRegistration();
  const sub = await reg?.pushManager.getSubscription();
  if (sub) { await post('/api/push/unsubscribe', { endpoint: sub.endpoint }); await sub.unsubscribe(); }
  state.pushOn = false;
}

// ---------- layout ----------
const NAV = [
  ['#/', '🏠', 'Dashboard'],
  ['#/patients', '🧑‍⚕️', 'Patients'],
  ['#/samples', '🧪', 'Samples'],
  ['#/antibiotics', '💊', 'Antibiotics'],
  ['#/followups', '📅', 'Follow-ups'],
  ['#/notifications', '🔔', 'Alerts'],
];
function shell(content) {
  const h = location.hash || '#/';
  const active = (href) => (href === '#/' ? h === '#/' || h === '' : h.startsWith(href));
  return html`
  <div class="shell">
    <nav class="nav">
      <div class="brand"><img src="/icons/icon.svg" alt=""> Infection Control</div>
      ${NAV.map(([href, ico, label]) => R`<a href="${href}" class="${active(href) ? 'active' : ''}"><span class="ico">${ico}</span><span>${label}</span>
        ${href === '#/notifications' ? R`<span class="badge js-unread ${state.unread ? '' : 'hidden'}">${state.unread}</span>` : ''}</a>`)}
      ${can('icn', 'doctor') ? R`<a href="#/reports" class="desktop-only ${active('#/reports') ? 'active' : ''}"><span class="ico">📊</span><span>Reports</span></a>` : ''}
      ${can() ? R`<a href="#/admin" class="desktop-only ${active('#/admin') ? 'active' : ''}"><span class="ico">⚙️</span><span>Admin</span></a>` : ''}
      <div class="spacer"></div>
      <a href="#/account" class="desktop-only ${active('#/account') ? 'active' : ''}"><span class="ico">👤</span><span>${state.me.name}</span></a>
      <div class="who">${ROLE_LABEL[state.me.role]}</div>
    </nav>
    <div>
      <div class="topbar"><strong>Infection Control</strong>
        <span class="row">${can('icn', 'doctor') ? R`<a href="#/reports">📊</a>` : ''}${can() ? R`<a href="#/admin">⚙️</a>` : ''}<a href="#/account">👤</a></span></div>
      <main id="main">${raw(content)}</main>
    </div>
  </div>`;
}

// ---------- views ----------
const routes = [
  [/^#\/login$/, viewLogin],
  [/^#?\/?$/, viewDashboard],
  [/^#\/patients$/, viewPatients],
  [/^#\/patients\/(\d+)(?:\/(\w+))?$/, viewPatient],
  [/^#\/samples(?:\/(\w+))?$/, viewSamples],
  [/^#\/antibiotics(?:\/(\w+))?$/, viewAntibiotics],
  [/^#\/followups(?:\/(\w+))?$/, viewFollowups],
  [/^#\/notifications$/, viewNotifications],
  [/^#\/reports$/, viewReports],
  [/^#\/admin$/, viewAdmin],
  [/^#\/account$/, viewAccount],
];

let renderSeq = 0;
async function render() {
  const seq = ++renderSeq;
  const hash = location.hash || '#/';
  if (!state.me && hash !== '#/login') {
    try { state.me = await get('/api/me'); connectEvents(); refreshUnread(); pushStatus().catch(() => {}); } catch { return; }
  }
  for (const [re, view] of routes) {
    const m = hash.match(re);
    if (!m) continue;
    try {
      const out = await view(...m.slice(1));
      if (seq !== renderSeq) return;
      if (view === viewLogin) { $('#app').innerHTML = out.html; out.bind?.(); return; }
      const y = window.scrollY;
      $('#app').innerHTML = shell(out.html);
      out.bind?.($('#main'));
      if (out.keepScroll) window.scrollTo(0, y);
    } catch (err) {
      if (seq !== renderSeq) return;
      if (state.me) $('#app').innerHTML = shell(html`<div class="card error">${err.message}</div>`);
    }
    return;
  }
  $('#app').innerHTML = shell('<div class="card">Page not found. <a href="#/">Go to dashboard</a></div>');
}
window.addEventListener('hashchange', render);

// login
async function viewLogin() {
  return {
    html: html`<div class="login"><form class="card stack" id="login">
      <div class="row"><img src="/icons/icon.svg" width="40" height="40" alt=""><div><h1>Infection Control</h1><div class="muted small">Sign in with your hospital account</div></div></div>
      <div class="field"><label for="u">Username</label><input id="u" name="username" autocomplete="username" required autofocus></div>
      <div class="field"><label for="p">Password</label><input id="p" name="password" type="password" autocomplete="current-password" required></div>
      <div class="error"></div>
      <button class="btn primary" type="submit" style="width:100%;justify-content:center">Sign in</button>
    </form></div>`,
    bind() {
      bindForm($('#login'), async (d) => {
        state.me = await post('/api/login', d);
        connectEvents(); refreshUnread(); pushStatus().catch(() => {});
        go('#/');
      });
    },
  };
}

// dashboard
async function viewDashboard() {
  const d = await get('/api/dashboard');
  const c = d.counts;
  const stat = (n, label, href, cls = '') => R`<a class="card stat ${n ? cls : ''}" href="${href}"><div class="n">${n}</div><div class="l">${label}</div></a>`;
  const push = await pushStatus().catch(() => 'unsupported');
  return {
    html: html`
    <div class="row spread"><div><h1>Good ${new Date().getHours() < 12 ? 'morning' : new Date().getHours() < 17 ? 'afternoon' : 'evening'}, ${state.me.name}</h1>
      <div class="muted">${fmtDate(today())}</div></div>
      <div class="row"><button class="btn primary" data-act="sample">🧪 Collect sample</button><button class="btn" data-act="photo">📷 Add photo</button></div></div>
    ${push === 'off' ? R`<div class="card row spread" style="margin-top:1rem;background:var(--primary-soft)"><div><b>Get alerts on this device</b><div class="small muted">Culture reports, MDRO alerts and antibiotic reviews, even when the app is closed.</div></div><button class="btn primary" data-act="push">Turn on notifications</button></div>` : ''}
    <div class="grid stats" style="margin-top:1rem">
      ${stat(c.samples_pending, 'Samples awaiting report', '#/samples', 'warn')}
      ${stat(c.reports_today, 'Culture reports today', '#/samples/reported')}
      ${stat(c.mdro_30d, 'MDRO isolates (30 days)', '#/samples/reported', 'alert')}
      ${stat(c.abx_active, 'Active antibiotic courses', '#/antibiotics')}
      ${stat(c.abx_review_due, 'Antibiotic reviews due', '#/antibiotics', 'alert')}
      ${stat(c.followups_due, 'Follow-ups due / overdue', '#/followups', 'warn')}
      ${stat(c.wound_concerns_30d, 'Wound concerns (30 days)', '#/patients', 'alert')}
      ${stat(c.admitted, 'Patients under surveillance', '#/patients')}
    </div>
    <div class="grid two" style="margin-top:.75rem">
      <div class="card"><h2 style="margin-top:0">Latest culture reports</h2>
        ${d.recent_reports.length ? R`<ul class="list">${d.recent_reports.map((s) => R`<li><a class="item-link" href="#/patients/${s.patient_id}/samples">
          <div class="row spread"><span class="item-title">${s.patient_name}</span>${tag(...RESULT[s.result] || ['—'])}</div>
          <div class="small muted">${s.sample_type} · ${s.source_site}${s.organism ? ' · ' + s.organism : ''} ${s.mdro ? R` ${tag(s.mdro, 'red')}` : ''}</div>
          <div class="small muted">${ago(s.reported_at)}</div></a></li>`)}</ul>` : R`<div class="empty">No reports yet</div>`}
      </div>
      <div class="card"><h2 style="margin-top:0">Needs action</h2>
        ${!d.reviews_due.length && !d.followups_due.length ? R`<div class="empty">Nothing due 🎉</div>` : ''}
        <ul class="list">
        ${d.reviews_due.map((a) => R`<li><a class="item-link" href="#/patients/${a.patient_id}/antibiotics">
          <div class="row spread"><span class="item-title">💊 Review ${a.drug}</span>${tag(a.indication, 'red')}</div>
          <div class="small muted">${a.patient_name} (${a.mrn}) · ${a.ward || ''} · due ${ago(a.next_review_at)}</div></a></li>`)}
        ${d.followups_due.map((f) => R`<li><a class="item-link" href="#/patients/${f.patient_id}/followups">
          <div class="row spread"><span class="item-title">📅 ${f.title}</span>${f.due_date < today() ? tag('Overdue', 'red') : tag('Today', 'amber')}</div>
          <div class="small muted">${f.patient_name} (${f.mrn}) · ${f.ward || ''}</div></a></li>`)}
        </ul>
      </div>
    </div>`,
    bind(root) {
      $('[data-act=sample]', root).onclick = () => pickPatient((p) => sampleForm(p));
      $('[data-act=photo]', root).onclick = () => pickPatient((p) => photoForm(p));
      const pb = $('[data-act=push]', root);
      if (pb) pb.onclick = () => enablePush().then(() => { toast('Notifications on for this device'); render(); }).catch(fail);
    },
  };
}

async function pickPatient(then) {
  const list = await get('/api/patients?status=admitted');
  openModal(html`<h2 style="margin-top:0">Choose patient</h2>
    <input id="pp-q" placeholder="Search name, MRN or ward" autofocus>
    <ul class="list" id="pp-list" style="max-height:50vh;overflow:auto;margin-top:.5rem"></ul>
    <div class="form-actions"><a class="btn" href="#/patients" data-close>Add new patient</a><button class="btn" data-close>Cancel</button></div>`, (dlg) => {
    const draw = () => {
      const q = $('#pp-q').value.toLowerCase();
      const rows = list.filter((p) => !q || `${p.name} ${p.mrn} ${p.ward}`.toLowerCase().includes(q)).slice(0, 50);
      $('#pp-list').innerHTML = rows.length ? html`${rows.map((p) => R`<li><a href="#" class="item-link" data-id="${p.id}"><div class="item-title">${p.name}</div>
        <div class="small muted">${p.mrn} · ${p.ward || ''} ${p.bed || ''}</div></a></li>`)}` : '<li class="empty">No patients found</li>';
      $$('[data-id]', dlg).forEach((a) => { a.onclick = (e) => { e.preventDefault(); then(list.find((p) => p.id === Number(a.dataset.id))); }; });
    };
    $('#pp-q').oninput = draw; draw();
    $('[href="#/patients"]', dlg).onclick = () => { closeModal(); setTimeout(() => patientForm(), 50); };
  });
}

// patients
async function viewPatients() {
  const params = new URLSearchParams(location.search);
  const status = sessionStorage.getItem('pstatus') || 'admitted';
  const list = await get(`/api/patients?status=${status}`);
  return {
    html: html`
    <div class="row spread"><h1>Patients</h1><button class="btn primary" data-act="new">+ New patient</button></div>
    <div class="row" style="margin:.75rem 0"><input id="q" class="grow" placeholder="Search name, MRN or ward" style="max-width:420px" value="${params.get('q') || ''}">
      <div class="seg">${[['admitted', 'In hospital'], ['discharged', 'Discharged'], ['all', 'All']].map(([v, l]) => R`<a href="#" data-status="${v}" class="${v === status ? 'active' : ''}">${l}</a>`)}</div></div>
    <div class="card table-wrap"><table><thead><tr><th>Patient</th><th>Ward / bed</th><th>Procedure</th><th>Status</th></tr></thead>
    <tbody id="rows"></tbody></table></div>`,
    bind(root) {
      $('[data-act=new]', root).onclick = () => patientForm();
      $$('[data-status]', root).forEach((a) => { a.onclick = (e) => { e.preventDefault(); sessionStorage.setItem('pstatus', a.dataset.status); render(); }; });
      const draw = () => {
        const q = $('#q').value.toLowerCase();
        const rows = list.filter((p) => !q || `${p.name} ${p.mrn} ${p.ward} ${p.consultant}`.toLowerCase().includes(q));
        $('#rows', root).innerHTML = rows.length ? html`${rows.map((p) => R`<tr style="cursor:pointer" data-href="#/patients/${p.id}">
          <td><a href="#/patients/${p.id}"><b>${p.name}</b></a><div class="small muted">${p.mrn} · ${p.age ?? ''}${p.sex ? ' ' + p.sex : ''}</div></td>
          <td>${p.ward || ''} ${p.bed || ''}</td>
          <td>${p.procedure_name || p.diagnosis || ''}${p.surgery_date ? R`<div class="small muted">Surgery ${fmtDate(p.surgery_date)}</div>` : ''}</td>
          <td><div class="row">${p.mdro ? tag(p.mdro, 'red') : ''}${p.pending_samples ? tag(`${p.pending_samples} pending`, 'amber') : ''}
            ${p.active_antibiotics ? tag(`${p.active_antibiotics} abx`, 'teal') : ''}${p.due_followups ? tag(`${p.due_followups} due`, 'red') : ''}</div></td></tr>`)}`
          : '<tr><td colspan="4" class="empty">No patients</td></tr>';
        $$('tr[data-href]', root).forEach((tr) => { tr.onclick = () => go(tr.dataset.href); });
      };
      $('#q').oninput = draw; draw();
    },
  };
}

function patientForm(p = {}) {
  openModal(html`<form class="stack"><h2 style="margin-top:0">${p.id ? 'Edit patient' : 'New patient'}</h2>
    <div class="form-grid">
      <div class="field"><label>MRN / IP no. *</label><input name="mrn" required value="${p.mrn || ''}"></div>
      <div class="field"><label>Name *</label><input name="name" required value="${p.name || ''}"></div>
      <div class="field"><label>Age</label><input name="age" type="number" min="0" max="130" value="${p.age ?? ''}"></div>
      <div class="field"><label>Sex</label><select name="sex">${options([['', '—'], ['M', 'Male'], ['F', 'Female'], ['O', 'Other']], p.sex || '')}</select></div>
      <div class="field"><label>Ward / unit</label><input name="ward" value="${p.ward || ''}" placeholder="e.g. Ortho ward, SICU"></div>
      <div class="field"><label>Bed</label><input name="bed" value="${p.bed || ''}"></div>
      <div class="field"><label>Consultant</label><input name="consultant" value="${p.consultant || ''}"></div>
      <div class="field"><label>Diagnosis</label><input name="diagnosis" value="${p.diagnosis || ''}"></div>
      <div class="field"><label>Procedure</label><input name="procedure_name" value="${p.procedure_name || ''}" placeholder="e.g. Total knee replacement"></div>
      <div class="field"><label>Surgery date</label><input name="surgery_date" type="date" value="${p.surgery_date || ''}"></div>
      <div class="field"><label>Wound class</label><select name="wound_class">${options([['', '—'], ['clean', 'Clean'], ['clean_contaminated', 'Clean-contaminated'], ['contaminated', 'Contaminated'], ['dirty', 'Dirty / infected']], p.wound_class || '')}</select></div>
      ${p.id ? R`<div class="field"><label>Status</label><select name="status">${options([['admitted', 'In hospital'], ['discharged', 'Discharged'], ['deceased', 'Deceased']], p.status)}</select></div>
        <div class="field"><label>Isolation</label><input name="isolation" value="${p.isolation || ''}" placeholder="e.g. Contact precautions"></div>` : ''}
    </div>
    <label class="check"><input type="checkbox" name="implant" ${p.implant ? 'checked' : ''}> Implant / prosthesis placed (90-day SSI surveillance)</label>
    <div class="small muted">With a surgery date, wound checks on POD 3, 7, 14 and SSI surveillance at 30 (and 90) days are scheduled automatically.</div>
    <div class="error"></div>
    <div class="form-actions"><button class="btn" data-close>Cancel</button><button class="btn primary" type="submit">Save</button></div></form>`, (dlg) => {
    bindForm($('form', dlg), async (d) => {
      if (p.id) { await api('PATCH', `/api/patients/${p.id}`, d); closeModal(); render(); }
      else { const r = await post('/api/patients', d); closeModal(); go(`#/patients/${r.id}`); }
    });
  });
}

async function viewPatient(id, tab = 'overview') {
  const p = await get(`/api/patients/${id}`);
  const tabs = [['overview', 'Overview'], ['samples', `Samples (${p.samples.length})`], ['photos', `Photos (${p.photos.length})`],
    ['antibiotics', `Antibiotics (${p.antibiotics.filter((a) => a.status === 'active').length})`], ['followups', 'Follow-ups']];
  const mdros = [...new Set(p.samples.map((s) => s.mdro).filter(Boolean))];
  const body = { overview: patientOverview, samples: patientSamples, photos: patientPhotos, antibiotics: patientAntibiotics, followups: patientFollowups }[tab] || patientOverview;
  return {
    keepScroll: true,
    html: html`
    <a href="#/patients" class="small">← Patients</a>
    <div class="ptitle" style="margin-top:.5rem"><div><h1>${p.name} ${p.status !== 'admitted' ? tag(p.status) : ''}</h1>
      <div class="facts"><span>MRN <b>${p.mrn}</b></span>${p.age != null ? R`<span><b>${p.age}</b> y ${p.sex || ''}</span>` : ''}
        ${p.ward ? R`<span>Ward <b>${p.ward}</b> ${p.bed ? R`bed <b>${p.bed}</b>` : ''}</span>` : ''}
        ${p.consultant ? R`<span>Consultant <b>${p.consultant}</b></span>` : ''}
        ${p.procedure_name ? R`<span>Procedure <b>${p.procedure_name}</b></span>` : ''}
        ${p.surgery_date ? R`<span>Surgery <b>${fmtDate(p.surgery_date)}</b> (POD <b>${p.pod}</b>)</span>` : ''}
        ${p.implant ? R`<span><b>Implant</b></span>` : ''}</div></div>
      <button class="btn" data-act="edit">Edit</button></div>
    ${p.isolation || mdros.length ? R`<div class="alert-bar">⚠️ ${p.isolation || 'Isolation required'}${mdros.length ? ' · ' + mdros.join(', ') : ''}</div>` : ''}
    <div class="tabs">${tabs.map(([k, l]) => R`<a href="#/patients/${p.id}/${k}" class="${k === tab ? 'active' : ''}">${l}</a>`)}</div>
    ${raw(body(p).html)}`,
    bind(root) {
      $('[data-act=edit]', root).onclick = () => patientForm(p);
      body(p).bind?.(root);
    },
  };
}

function patientOverview(p) {
  const events = [
    ...p.samples.map((s) => ({ at: s.collected_at, ico: '🧪', t: `${s.sample_type} collected – ${s.source_site}`, sub: s.collected_by_name })),
    ...p.samples.filter((s) => s.reported_at).map((s) => ({ at: s.reported_at, ico: '📋', t: `Culture reported: ${RESULT[s.result]?.[0] || ''}${s.organism ? ' – ' + s.organism : ''}`, sub: s.mdro ? `MDRO: ${s.mdro}` : '' })),
    ...p.antibiotics.map((a) => ({ at: a.start_at, ico: '💊', t: `${a.drug} started (${a.indication})`, sub: [a.dose, a.route, a.frequency].filter(Boolean).join(' ') })),
    ...p.antibiotics.filter((a) => a.stopped_at).map((a) => ({ at: a.stopped_at, ico: '⏹', t: `${a.drug} stopped`, sub: a.stop_reason })),
    ...p.photos.map((ph) => ({ at: ph.taken_at, ico: '📷', t: `${PHOTO_CAT[ph.category]} photo${ph.pod != null ? ' (POD ' + ph.pod + ')' : ''}`, sub: ph.wound_status ? WOUND[ph.wound_status][0] : ph.notes })),
    ...p.followups.filter((f) => f.done_at).map((f) => ({ at: f.done_at, ico: '✅', t: f.title, sub: (f.ssi_detected ? 'SSI detected. ' : '') + (f.outcome || '') })),
  ].sort((a, b) => b.at.localeCompare(a.at));
  return {
    html: html`
    <div class="row" style="margin-bottom:.75rem">
      <button class="btn primary" data-act="sample">🧪 Collect sample</button><button class="btn" data-act="photo">📷 Add photo</button>
      ${can('doctor', 'icn') ? R`<button class="btn" data-act="abx">💊 Start antibiotic</button>` : ''}</div>
    <div class="card"><h2 style="margin-top:0">Timeline</h2>
    ${events.length ? R`<ul class="list">${events.map((e) => R`<li class="row" style="align-items:flex-start"><span>${e.ico}</span><div class="grow"><div>${e.t}</div>
      ${e.sub ? R`<div class="small muted">${e.sub}</div>` : ''}</div><span class="small muted">${fmt(e.at)}</span></li>`)}</ul>` : R`<div class="empty">No activity yet</div>`}</div>`,
    bind(root) {
      $('[data-act=sample]', root).onclick = () => sampleForm(p);
      $('[data-act=photo]', root).onclick = () => photoForm(p);
      const ab = $('[data-act=abx]', root); if (ab) ab.onclick = () => abxForm(p);
    },
  };
}

// samples
function sampleCard(s, { showPatient = false } = {}) {
  const [stLabel, stColor] = SAMPLE_STATUS[s.status];
  return R`<div class="card" data-sample="${s.id}">
    <div class="row spread"><div><span class="item-title">${s.sample_type}</span> <span class="muted">from</span> <b>${s.source_site}</b></div>
      <div class="row">${s.result ? tag(...RESULT[s.result]) : tag(stLabel, stColor)}${s.mdro ? tag(s.mdro, 'red') : ''}</div></div>
    ${showPatient ? R`<div><a href="#/patients/${s.patient_id}/samples"><b>${s.patient_name}</b></a> <span class="small muted">${s.mrn} · ${s.ward || ''}</span></div>` : ''}
    <div class="small muted">Collected ${fmt(s.collected_at)}${s.location ? ' at ' + s.location : ''}${s.collected_by_name ? ' by ' + s.collected_by_name : ''}
      ${s.lab_no ? ' · Lab no. ' + s.lab_no : ''}${s.received_at ? ' · received ' + fmt(s.received_at) : ''}</div>
    ${s.notes ? R`<div class="small">${s.notes}</div>` : ''}
    ${s.status === 'reported' ? R`<div style="margin-top:.5rem"><div><b>${RESULT[s.result][0]}</b>${s.organism ? ': ' + s.organism : ''}${s.colony_count ? ' (' + s.colony_count + ')' : ''}</div>
      ${s.sensitivity.length ? R`<div class="sens">${s.sensitivity.map((x) => R`<span class="${x.result}">${x.antibiotic} ${x.result}</span>`)}</div>` : ''}
      ${s.report_notes ? R`<div class="small" style="margin-top:.3rem">${s.report_notes}</div>` : ''}
      <div class="small muted">Reported ${fmt(s.reported_at)}${s.reported_by_name ? ' by ' + s.reported_by_name : ''}</div></div>` : ''}
    ${can('lab', 'icn') ? R`<div class="row" style="margin-top:.6rem">
      ${s.status === 'collected' ? R`<button class="btn sm" data-receive="${s.id}">Mark received in lab</button>` : ''}
      <button class="btn sm ${s.status === 'reported' ? '' : 'primary'}" data-report="${s.id}">${s.status === 'reported' ? 'Amend report' : 'Enter culture report'}</button></div>` : ''}
  </div>`;
}
function bindSampleActions(root, samples) {
  $$('[data-receive]', root).forEach((b) => {
    b.onclick = () => openModal(html`<form class="stack"><h2 style="margin-top:0">Receive sample</h2>
      <div class="field"><label>Lab number (optional)</label><input name="lab_no" autofocus></div><div class="error"></div>
      <div class="form-actions"><button class="btn" data-close>Cancel</button><button class="btn primary" type="submit">Mark received</button></div></form>`, (dlg) => {
      bindForm($('form', dlg), async (d) => { await post(`/api/samples/${b.dataset.receive}/receive`, d); closeModal(); render(); });
    });
  });
  $$('[data-report]', root).forEach((b) => { b.onclick = () => reportForm(samples.find((s) => s.id === Number(b.dataset.report))); });
}

function patientSamples(p) {
  return {
    html: html`<div class="row" style="margin-bottom:.75rem"><button class="btn primary" data-act="sample">🧪 Collect sample</button></div>
      ${p.samples.length ? p.samples.map((s) => sampleCard(s)) : R`<div class="card empty">No samples yet</div>`}`,
    bind(root) { $('[data-act=sample]', root).onclick = () => sampleForm(p); bindSampleActions(root, p.samples); },
  };
}

function sampleForm(p) {
  openModal(html`<form class="stack"><h2 style="margin-top:0">Collect sample – ${p.name}</h2>
    <div class="small muted">Lab, infection control and the team are notified as soon as you save.</div>
    <div class="form-grid">
      <div class="field"><label>Sample type *</label><input name="sample_type" list="dl-st" required placeholder="e.g. Pus swab"></div>
      <div class="field"><label>Site / source *</label><input name="source_site" required placeholder="e.g. Left knee wound, central line"></div>
      <div class="field"><label>Collected at (location)</label><input name="location" value="${p.ward || ''}" placeholder="Ward, OT, ICU…"></div>
      <div class="field"><label>Collection time</label><input name="collected_at" type="datetime-local" value="${nowLocalInput()}"></div>
    </div>
    <div class="field"><label>Notes</label><textarea name="notes" placeholder="Clinical details, on antibiotics?, fever…"></textarea></div>
    ${datalist('dl-st', SAMPLE_TYPES)}
    <div class="error"></div>
    <div class="form-actions"><button class="btn" data-close>Cancel</button><button class="btn primary" type="submit">Save & notify</button></div></form>`, (dlg) => {
    bindForm($('form', dlg), async (d) => {
      d.patient_id = p.id;
      d.collected_at = d.collected_at ? new Date(d.collected_at).toISOString() : '';
      await post('/api/samples', d);
      closeModal();
      toast('Sample recorded', 'Notification sent');
      render();
    });
  });
}

function reportForm(s) {
  openModal(html`<form class="stack"><h2 style="margin-top:0">Culture report</h2>
    <div class="small muted">${s.sample_type} from ${s.source_site} · collected ${fmt(s.collected_at)}</div>
    <div class="form-grid">
      <div class="field"><label>Result *</label><select name="result" required>${options([['', 'Choose…'], ['no_growth', 'No growth'], ['growth', 'Growth'], ['mixed', 'Mixed growth'], ['contaminant', 'Probable contaminant']], s.result || '')}</select></div>
      <div class="field"><label>Lab number</label><input name="lab_no" value="${s.lab_no || ''}"></div>
      <div class="field js-growth"><label>Organism</label><input name="organism" list="dl-org" value="${s.organism || ''}"></div>
      <div class="field js-growth"><label>Colony count</label><input name="colony_count" value="${s.colony_count || ''}" placeholder="e.g. >10⁵ CFU/ml"></div>
      <div class="field js-growth"><label>MDRO</label><select name="mdro">${options([['', 'None'], ...MDROS.map((m) => [m, m])], s.mdro || '')}</select></div>
    </div>
    <div class="js-growth"><div class="row spread"><span class="label">Antibiotic sensitivity</span>
      <span class="row">${Object.keys(PANELS).map((k) => R`<button class="btn sm" type="button" data-panel="${k}">+ ${k}</button>`)}<button class="btn sm" type="button" data-add>+ Row</button></span></div>
      <div id="sens" style="margin-top:.5rem"></div></div>
    <div class="field"><label>Comments</label><textarea name="report_notes">${s.report_notes || ''}</textarea></div>
    ${datalist('dl-org', ORGANISMS)}${datalist('dl-abx', ANTIBIOTICS)}
    <div class="error"></div>
    <div class="form-actions"><button class="btn" data-close>Cancel</button><button class="btn primary" type="submit">Publish report & notify</button></div></form>`, (dlg) => {
    const form = $('form', dlg);
    const box = $('#sens', dlg);
    const addRow = (name = '', res = '') => {
      if (name && $$('input', box).some((i) => i.value.toLowerCase() === name.toLowerCase())) return;
      const row = document.createElement('div');
      row.className = 'sens-row';
      row.innerHTML = html`<input list="dl-abx" placeholder="Antibiotic" value="${name}"><select>${options([['', '—'], ['S', 'S – sensitive'], ['I', 'I – intermediate'], ['R', 'R – resistant']], res)}</select><button class="btn sm" type="button" aria-label="Remove">×</button>`;
      $('button', row).onclick = () => row.remove();
      box.append(row);
    };
    s.sensitivity.forEach((x) => addRow(x.antibiotic, x.result));
    $('[data-add]', dlg).onclick = () => addRow();
    $$('[data-panel]', dlg).forEach((b) => { b.onclick = () => PANELS[b.dataset.panel].forEach((n) => addRow(n)); });
    const sync = () => $$('.js-growth', dlg).forEach((el) => el.classList.toggle('hidden', !['growth', 'mixed'].includes(form.result.value)));
    form.result.onchange = sync; sync();
    bindForm(form, async (d) => {
      d.sensitivity = $$('.sens-row', box).map((r) => ({ antibiotic: $('input', r).value.trim(), result: $('select', r).value })).filter((x) => x.antibiotic && x.result);
      if (!['growth', 'mixed'].includes(d.result)) { d.organism = ''; d.mdro = ''; d.sensitivity = []; d.colony_count = ''; }
      if (d.result === 'growth' && !d.organism) throw new Error('Enter the organism');
      await post(`/api/samples/${s.id}/report`, d);
      closeModal();
      toast('Report published', 'Team notified');
      render();
    });
  });
}

async function viewSamples(filter = 'pending') {
  const list = await get(`/api/samples?status=${filter}`);
  return {
    html: html`<div class="row spread"><h1>Samples & cultures</h1><button class="btn primary" data-act="sample">🧪 Collect sample</button></div>
      <div class="seg" style="margin:.75rem 0">${[['pending', 'Awaiting report'], ['reported', 'Reported'], ['all', 'All']].map(([v, l]) => R`<a href="#/samples/${v}" class="${v === filter ? 'active' : ''}">${l}</a>`)}</div>
      ${list.length ? list.map((s) => sampleCard(s, { showPatient: true })) : R`<div class="card empty">No samples</div>`}`,
    bind(root) { $('[data-act=sample]', root).onclick = () => pickPatient((p) => sampleForm(p)); bindSampleActions(root, list); },
  };
}

// photos
function patientPhotos(p) {
  const groups = ['pre_op', 'intra_op', 'wound'];
  return {
    html: html`<div class="row" style="margin-bottom:.75rem"><button class="btn primary" data-act="photo">📷 Add photos</button>
      ${p.photos.some((x) => x.category === 'wound') ? R`<button class="btn" data-act="compare">Compare healing</button>` : ''}</div>
    ${groups.map((g) => {
      const items = p.photos.filter((x) => x.category === g);
      return R`<h2>${PHOTO_CAT[g]} <span class="muted small">(${items.length})</span></h2>
        ${items.length ? R`<div class="photo-grid">${items.map((ph) => R`<button class="photo" data-photo="${ph.id}">
          <img src="/api/photos/${ph.id}/file" loading="lazy" alt="${PHOTO_CAT[ph.category]} photo">
          ${ph.wound_status ? R`<span class="tag ${WOUND[ph.wound_status][1]}">${WOUND[ph.wound_status][0]}</span>` : ''}
          <div class="cap">${ph.pod != null ? `POD ${ph.pod} · ` : ''}${fmt(ph.taken_at)}</div></button>`)}</div>`
          : R`<div class="card empty small">No ${PHOTO_CAT[g].toLowerCase()} photos</div>`}`;
    })}`,
    bind(root) {
      $('[data-act=photo]', root).onclick = () => photoForm(p);
      const cmp = $('[data-act=compare]', root);
      if (cmp) cmp.onclick = () => compareWounds(p);
      $$('[data-photo]', root).forEach((b) => {
        b.onclick = () => {
          const ph = p.photos.find((x) => x.id === Number(b.dataset.photo));
          const v = $('#viewer');
          $('img', v).src = `/api/photos/${ph.id}/file`;
          $('.viewer-caption', v).innerHTML = html`<b>${PHOTO_CAT[ph.category]}</b>${ph.pod != null ? ` · POD ${ph.pod}` : ''} · ${fmt(ph.taken_at)}
            ${ph.wound_status ? ' · ' + WOUND[ph.wound_status][0] : ''}${ph.notes ? R`<br>${ph.notes}` : ''}<br><span class="small">by ${ph.uploaded_by_name || '—'}</span>
            ${can() || ph.uploaded_by_name === state.me.name ? R` · <a href="#" data-del style="color:#fca5a5">Delete</a>` : ''}`;
          const del = $('[data-del]', v);
          if (del) del.onclick = async (e) => { e.preventDefault(); if (!confirm('Delete this photo?')) return; await api('DELETE', `/api/photos/${ph.id}`).catch(fail); v.close(); render(); };
          v.showModal();
        };
      });
    },
  };
}

function compareWounds(p) {
  const items = p.photos.filter((x) => x.category === 'wound' || x.category === 'intra_op');
  openModal(html`<h2 style="margin-top:0">Wound healing – ${p.name}</h2>
    <div style="display:flex;gap:.6rem;overflow-x:auto;padding-bottom:.5rem">${items.map((ph) => R`<figure style="margin:0;flex:0 0 220px">
      <img src="/api/photos/${ph.id}/file" style="width:220px;height:220px;object-fit:cover;border-radius:10px" alt="">
      <figcaption class="small"><b>${ph.pod != null ? `POD ${ph.pod}` : fmtDate(ph.taken_at)}</b> ${ph.wound_status ? tag(...WOUND[ph.wound_status]) : tag(PHOTO_CAT[ph.category])}
      ${ph.notes ? R`<div class="muted">${ph.notes}</div>` : ''}</figcaption></figure>`)}</div>
    <div class="form-actions"><button class="btn" data-close>Close</button></div>`);
  $('#modal').style.width = 'min(1000px, 96vw)';
  $('#modal').addEventListener('close', () => { $('#modal').style.width = ''; }, { once: true });
}

function photoForm(p) {
  const pod = p.surgery_date ? Math.round((new Date(today()) - new Date(p.surgery_date)) / 864e5) : null;
  const defCat = pod == null ? 'pre_op' : pod <= 0 ? 'intra_op' : 'wound';
  openModal(html`<form class="stack"><h2 style="margin-top:0">Add photos – ${p.name}</h2>
    <div class="field"><label>Photos *</label><input name="photos" type="file" accept="image/*" capture="environment" multiple required></div>
    <div id="preview" class="photo-grid"></div>
    <div class="form-grid">
      <div class="field"><label>Category *</label><select name="category">${options(Object.entries(PHOTO_CAT), defCat)}</select></div>
      <div class="field"><label>Taken at</label><input name="taken_at" type="datetime-local" value="${nowLocalInput()}"></div>
      <div class="field js-wound"><label>Wound status</label><select name="wound_status">${options([['', '—'], ...Object.entries(WOUND).map(([k, v]) => [k, v[0]])], '')}</select></div>
    </div>
    ${pod != null ? R`<div class="small muted">Surgery ${fmtDate(p.surgery_date)} – today is POD ${pod}.</div>` : ''}
    <div class="field"><label>Notes</label><textarea name="notes" placeholder="Wound appearance, dressing, drain…"></textarea></div>
    <div class="small muted">Discharge, dehiscence or suspected SSI alerts the surgical team and infection control.</div>
    <div class="error"></div>
    <div class="form-actions"><button class="btn" data-close>Cancel</button><button class="btn primary" type="submit">Upload</button></div></form>`, (dlg) => {
    const form = $('form', dlg);
    const sync = () => $('.js-wound', dlg).classList.toggle('hidden', form.category.value !== 'wound');
    form.category.onchange = sync; sync();
    form.photos.onchange = () => {
      $('#preview', dlg).innerHTML = '';
      [...form.photos.files].forEach((f) => {
        const d = document.createElement('div'); d.className = 'photo';
        const img = document.createElement('img'); img.src = URL.createObjectURL(f); d.append(img); $('#preview', dlg).append(d);
      });
    };
    bindForm(form, async (d) => {
      const fd = new FormData();
      fd.append('patient_id', p.id);
      fd.append('category', d.category);
      fd.append('taken_at', d.taken_at ? new Date(d.taken_at).toISOString() : '');
      if (d.category === 'wound') fd.append('wound_status', d.wound_status || '');
      fd.append('notes', d.notes || '');
      for (const f of form.photos.files) fd.append('photos', await shrinkImage(f));
      $('button[type=submit]', form).textContent = 'Uploading…';
      await api('POST', '/api/photos', fd);
      closeModal();
      toast('Photos saved');
      go(`#/patients/${p.id}/photos`);
    });
  });
}

// antibiotics
function abxRow(a, { showPatient = false } = {}) {
  return R`<div class="card">
    <div class="row spread"><div><span class="item-title">${a.drug}</span> <span class="muted">${[a.dose, a.route, a.frequency].filter(Boolean).join(' ')}</span></div>
      <div class="row">${tag(a.indication, a.indication === 'definitive' ? 'green' : a.indication === 'empirical' ? 'amber' : 'teal')}
        ${a.status === 'active' ? tag(`Day ${a.day}${a.planned_days ? ' / ' + a.planned_days : ''}`, a.course_exceeded ? 'red' : '') : tag('Stopped')}
        ${a.review_due ? tag('Review due', 'red') : ''}</div></div>
    ${showPatient ? R`<div><a href="#/patients/${a.patient_id}/antibiotics"><b>${a.patient_name}</b></a> <span class="small muted">${a.mrn} · ${a.ward || ''} ${a.bed || ''}</span></div>` : ''}
    <div class="small muted">Started ${fmt(a.start_at)}${a.prescribed_by ? ' by ' + a.prescribed_by : ''}
      ${a.status === 'active' && a.next_review_at ? ` · next review ${fmt(a.next_review_at)}` : ''}${a.stopped_at ? ` · stopped ${fmt(a.stopped_at)} (${a.stop_reason || ''})` : ''}</div>
    ${a.notes ? R`<div class="small">${a.notes}</div>` : ''}
    ${a.reviews?.length ? R`<ul class="list small" style="margin-top:.4rem">${a.reviews.map((r) => R`<li>${fmt(r.reviewed_at)} · <b>${DECISION[r.decision]}</b>${r.notes ? ' – ' + r.notes : ''} <span class="muted">(${r.reviewed_by_name || ''})</span></li>`)}</ul>` : ''}
    ${a.status === 'active' && can('doctor', 'icn') ? R`<div class="row" style="margin-top:.6rem"><button class="btn sm primary" data-review="${a.id}">Review</button><button class="btn sm danger" data-stop="${a.id}">Stop</button></div>` : ''}
  </div>`;
}
function bindAbx(root, list) {
  $$('[data-review]', root).forEach((b) => {
    const a = list.find((x) => x.id === Number(b.dataset.review));
    b.onclick = () => openModal(html`<form class="stack"><h2 style="margin-top:0">Review ${a.drug}</h2>
      <div class="small muted">Day ${a.day}${a.planned_days ? ` of ${a.planned_days}` : ''} · ${a.indication}</div>
      <div class="field"><label>Decision *</label><select name="decision" required>${options(Object.entries(DECISION), 'continue')}</select></div>
      <div class="form-grid js-cont"><div class="field"><label>Next review in (hours)</label><input name="next_review_hours" type="number" min="1" value="48"></div>
        <div class="field"><label>Planned total days</label><input name="planned_days" type="number" min="1" value="${a.planned_days ?? ''}"></div></div>
      <div class="field"><label>Notes</label><textarea name="notes" placeholder="Culture result, clinical status, new agent…"></textarea></div>
      <div class="small muted js-stopnote hidden">This order will be closed. Enter the new agent (if any) as a new antibiotic.</div>
      <div class="error"></div>
      <div class="form-actions"><button class="btn" data-close>Cancel</button><button class="btn primary" type="submit">Save review</button></div></form>`, (dlg) => {
      const f = $('form', dlg);
      const sync = () => { const cont = f.decision.value === 'continue'; $('.js-cont', dlg).classList.toggle('hidden', !cont); $('.js-stopnote', dlg).classList.toggle('hidden', cont); };
      f.decision.onchange = sync; sync();
      bindForm(f, async (d) => {
        await post(`/api/antibiotics/${a.id}/review`, d);
        closeModal();
        if (['de_escalate', 'escalate', 'iv_to_oral'].includes(d.decision) && a.patient_id) {
          toast('Review saved', 'Now enter the new antibiotic');
          const p = await get(`/api/patients/${a.patient_id}`);
          abxForm(p);
        }
        render();
      });
    });
  });
  $$('[data-stop]', root).forEach((b) => {
    b.onclick = () => openModal(html`<form class="stack"><h2 style="margin-top:0">Stop antibiotic</h2>
      <div class="field"><label>Reason</label><select name="reason">${options(['Course complete', 'Culture negative', 'No infection', 'Adverse reaction', 'Switched agent', 'Discharged', 'Other'].map((x) => [x, x]), 'Course complete')}</select></div>
      <div class="error"></div><div class="form-actions"><button class="btn" data-close>Cancel</button><button class="btn danger" type="submit">Stop</button></div></form>`, (dlg) => {
      bindForm($('form', dlg), async (d) => { await post(`/api/antibiotics/${b.dataset.stop}/stop`, d); closeModal(); render(); });
    });
  });
}

function patientAntibiotics(p) {
  const list = p.antibiotics.map((a) => ({ ...a, patient_id: p.id }));
  return {
    html: html`${can('doctor', 'icn') ? R`<div class="row" style="margin-bottom:.75rem"><button class="btn primary" data-act="abx">💊 Start antibiotic</button></div>` : ''}
      ${list.length ? list.map((a) => abxRow(a)) : R`<div class="card empty">No antibiotics recorded</div>`}`,
    bind(root) { const b = $('[data-act=abx]', root); if (b) b.onclick = () => abxForm(p); bindAbx(root, list); },
  };
}

function abxForm(p) {
  const reported = (p.samples || []).filter((s) => s.status === 'reported' && s.result === 'growth');
  openModal(html`<form class="stack"><h2 style="margin-top:0">Start antibiotic – ${p.name}</h2>
    <div class="form-grid">
      <div class="field"><label>Drug *</label><input name="drug" list="dl-abx" required></div>
      <div class="field"><label>Indication *</label><select name="indication">${options([['empirical', 'Empirical'], ['definitive', 'Definitive (culture-guided)'], ['prophylaxis', 'Surgical prophylaxis']], reported.length ? 'definitive' : 'empirical')}</select></div>
      <div class="field"><label>Dose</label><input name="dose" placeholder="e.g. 1 g"></div>
      <div class="field"><label>Route</label><select name="route">${options([['IV', 'IV'], ['PO', 'Oral'], ['IM', 'IM'], ['Topical', 'Topical']], 'IV')}</select></div>
      <div class="field"><label>Frequency</label><input name="frequency" placeholder="e.g. q8h, BD"></div>
      <div class="field"><label>Start</label><input name="start_at" type="datetime-local" value="${nowLocalInput()}"></div>
      <div class="field"><label>Planned days</label><input name="planned_days" type="number" min="1" placeholder="e.g. 7"></div>
      <div class="field"><label>Review after (hours)</label><input name="review_hours" type="number" min="0" placeholder="default 24/48/72"></div>
      ${reported.length ? R`<div class="field"><label>Based on culture</label><select name="sample_id">${options([['', '—'], ...reported.map((s) => [String(s.id), `${s.organism} – ${s.sample_type} ${fmtDate(s.reported_at)}`])], '')}</select></div>` : ''}
    </div>
    <div class="field"><label>Notes</label><textarea name="notes"></textarea></div>
    ${datalist('dl-abx', ANTIBIOTICS)}
    <div class="small muted">A review reminder is sent automatically (prophylaxis 24 h, empirical 48 h, definitive 72 h) and again when the planned course ends.</div>
    <div class="error"></div>
    <div class="form-actions"><button class="btn" data-close>Cancel</button><button class="btn primary" type="submit">Start</button></div></form>`, (dlg) => {
    bindForm($('form', dlg), async (d) => {
      d.patient_id = p.id;
      d.start_at = d.start_at ? new Date(d.start_at).toISOString() : '';
      await post('/api/antibiotics', d);
      closeModal(); render();
    });
  });
}

async function viewAntibiotics(filter = 'active') {
  const list = await get(`/api/antibiotics?status=${filter}`);
  const due = list.filter((a) => a.review_due || a.course_exceeded);
  const rest = list.filter((a) => !(a.review_due || a.course_exceeded));
  return {
    html: html`<h1>Antibiotic stewardship</h1>
      <div class="seg" style="margin:.75rem 0">${[['active', 'Active'], ['stopped', 'Stopped'], ['all', 'All']].map(([v, l]) => R`<a href="#/antibiotics/${v}" class="${v === filter ? 'active' : ''}">${l}</a>`)}</div>
      ${filter === 'active' ? R`<div class="small muted" style="margin-bottom:.5rem">${list.length} active courses · ${due.length} need review</div>` : ''}
      ${due.length ? R`<h2>Needs review</h2>${due.map((a) => abxRow(a, { showPatient: true }))}<h2>Others</h2>` : ''}
      ${rest.length ? rest.map((a) => abxRow(a, { showPatient: true })) : R`<div class="card empty">None</div>`}`,
    bind(root) { bindAbx(root, list); },
  };
}

// follow-ups
function followupRow(f, { showPatient = false } = {}) {
  const status = f.status === 'done' ? tag('Done', 'green') : f.overdue || (f.due_date < today() && f.status === 'pending') ? tag('Overdue', 'red') : f.due_date === today() ? tag('Today', 'amber') : tag(fmtDate(f.due_date));
  return R`<li><div class="row spread"><div><span class="item-title">${f.title}</span> ${status} ${f.ssi_detected ? tag('SSI', 'red') : ''}</div>
    ${f.status === 'pending' ? R`<span class="row"><button class="btn sm primary" data-done="${f.id}">Complete</button><button class="btn sm" data-cancel="${f.id}">Cancel</button></span>` : ''}</div>
    ${showPatient ? R`<div class="small"><a href="#/patients/${f.patient_id}/followups"><b>${f.patient_name}</b></a> <span class="muted">${f.mrn} · ${f.ward || ''} ${f.procedure_name ? '· ' + f.procedure_name : ''}${f.surgery_date ? ' · surgery ' + fmtDate(f.surgery_date) : ''}</span></div>` : ''}
    <div class="small muted">Due ${fmtDate(f.due_date)}${f.done_at ? ` · done ${fmt(f.done_at)}${f.done_by_name ? ' by ' + f.done_by_name : ''}` : ''}${f.outcome ? ' · ' + f.outcome : ''}${f.notes ? ' · ' + f.notes : ''}</div></li>`;
}
function bindFollowups(root, list) {
  $$('[data-done]', root).forEach((b) => {
    const f = list.find((x) => x.id === Number(b.dataset.done));
    b.onclick = () => openModal(html`<form class="stack"><h2 style="margin-top:0">${f.title}</h2>
      ${['wound_check', 'ssi_surveillance'].includes(f.type) ? R`<div class="field"><label>Surgical site infection?</label><select name="ssi">${options([['no', 'No signs of SSI'], ['yes', 'Yes – SSI present'], ['', 'Not assessed']], 'no')}</select></div>` : ''}
      <div class="field"><label>Outcome / notes</label><textarea name="outcome" placeholder="Wound healthy, sutures removed, phone follow-up…"></textarea></div>
      <div class="error"></div><div class="form-actions"><button class="btn" data-close>Cancel</button><button class="btn primary" type="submit">Mark complete</button></div></form>`, (dlg) => {
      bindForm($('form', dlg), async (d) => {
        await post(`/api/followups/${f.id}/complete`, { outcome: d.outcome, ssi_detected: d.ssi === 'yes' ? true : d.ssi === 'no' ? false : null });
        closeModal(); render();
      });
    });
  });
  $$('[data-cancel]', root).forEach((b) => { b.onclick = async () => { if (confirm('Cancel this follow-up?')) { await post(`/api/followups/${b.dataset.cancel}/cancel`).catch(fail); render(); } }; });
}

function patientFollowups(p) {
  const list = p.followups.map((f) => ({ ...f, overdue: f.status === 'pending' && f.due_date < today() }));
  return {
    html: html`<div class="row" style="margin-bottom:.75rem"><button class="btn primary" data-act="fu">+ Add follow-up</button></div>
      <div class="card">${list.length ? R`<ul class="list">${list.map((f) => followupRow(f))}</ul>` : R`<div class="empty">No follow-ups. Add a surgery date to schedule SSI surveillance automatically.</div>`}</div>`,
    bind(root) {
      bindFollowups(root, list);
      $('[data-act=fu]', root).onclick = () => openModal(html`<form class="stack"><h2 style="margin-top:0">Add follow-up</h2>
        <div class="form-grid"><div class="field"><label>Type</label><select name="type">${options([['wound_check', 'Wound check'], ['ssi_surveillance', 'SSI surveillance'], ['antibiotic_review', 'Antibiotic review'], ['culture_review', 'Culture review'], ['other', 'Other']], 'wound_check')}</select></div>
        <div class="field"><label>Due date *</label><input name="due_date" type="date" required value="${today()}"></div></div>
        <div class="field"><label>Title *</label><input name="title" required placeholder="e.g. Phone call – wound status"></div>
        <div class="field"><label>Notes</label><textarea name="notes"></textarea></div>
        <div class="error"></div><div class="form-actions"><button class="btn" data-close>Cancel</button><button class="btn primary" type="submit">Add</button></div></form>`, (dlg) => {
        bindForm($('form', dlg), async (d) => { await post('/api/followups', { ...d, patient_id: p.id }); closeModal(); render(); });
      });
    },
  };
}

async function viewFollowups(scope = 'due') {
  const list = await get(`/api/followups?scope=${scope}`);
  return {
    html: html`<h1>Follow-ups</h1>
      <div class="seg" style="margin:.75rem 0">${[['due', 'Due & overdue'], ['week', 'Next 7 days'], ['pending', 'All pending'], ['done', 'Completed']].map(([v, l]) => R`<a href="#/followups/${v}" class="${v === scope ? 'active' : ''}">${l}</a>`)}</div>
      <div class="card">${list.length ? R`<ul class="list">${list.map((f) => followupRow(f, { showPatient: true }))}</ul>` : R`<div class="empty">Nothing here</div>`}</div>`,
    bind(root) { bindFollowups(root, list); },
  };
}

// notifications
async function viewNotifications() {
  const { items, unread } = await get('/api/notifications?limit=150');
  state.unread = unread; updateBadge();
  const push = await pushStatus().catch(() => 'unsupported');
  return {
    html: html`<div class="row spread"><h1>Alerts</h1><div class="row">
      ${push === 'on' ? R`<button class="btn sm" data-act="pushoff">🔕 Turn off on this device</button>` : push === 'unsupported' ? '' : R`<button class="btn sm primary" data-act="push">🔔 Notify this device</button>`}
      <button class="btn sm" data-act="readall">Mark all read</button></div></div>
      ${push === 'blocked' ? R`<div class="small error">Notifications are blocked in this browser's site settings.</div>` : ''}
      <div class="card" style="margin-top:.75rem">${items.length ? R`<ul class="list">${items.map((n) => R`<li class="notif ${n.read ? '' : 'unread'} ${n.priority}"><span class="dot"></span>
        <a class="item-link grow" href="${n.link || '#/'}" data-read="${n.id}"><div class="item-title">${n.title}</div><div class="small">${n.body || ''}</div>
        <div class="small muted">${ago(n.created_at)}</div></a></li>`)}</ul>` : R`<div class="empty">No alerts yet</div>`}</div>`,
    bind(root) {
      $('[data-act=readall]', root).onclick = async () => { await post('/api/notifications/read-all'); render(); };
      const on = $('[data-act=push]', root); if (on) on.onclick = () => enablePush().then(() => { toast('Notifications on for this device'); render(); }).catch(fail);
      const off = $('[data-act=pushoff]', root); if (off) off.onclick = () => disablePush().then(render).catch(fail);
      $$('[data-read]', root).forEach((a) => { a.addEventListener('click', () => { post(`/api/notifications/${a.dataset.read}/read`).then(refreshUnread); }); });
    },
  };
}

// reports
async function viewReports() {
  const from = sessionStorage.getItem('rfrom') || '';
  const to = sessionStorage.getItem('rto') || '';
  const r = await get(`/api/reports/summary?from=${from}&to=${to}`);
  const bars = (rows, key, val) => {
    const max = Math.max(1, ...rows.map((x) => x[val]));
    return rows.length ? R`${rows.map((x) => R`<div class="bar-row"><span>${x[key]}</span><div class="bar-track"><div class="bar" style="width:${(x[val] / max) * 100}%"></div></div><span class="v">${x[val]}</span></div>`)}` : R`<div class="empty">No data</div>`;
  };
  const a = r.antibiotics;
  const totalCultures = r.cultures.results.reduce((s, x) => s + x.n, 0);
  return {
    html: html`<div class="row spread"><h1>Reports</h1>
      <form class="row" id="range"><input type="date" name="from" value="${r.from}" style="width:auto"> – <input type="date" name="to" value="${r.to}" style="width:auto"><button class="btn sm" type="submit">Apply</button></form></div>
      <div class="grid stats" style="margin-top:1rem">
        <div class="card stat"><div class="n">${r.ssi.rate_percent ?? '—'}${r.ssi.rate_percent != null ? '%' : ''}</div><div class="l">SSI rate (${r.ssi.ssi}/${r.ssi.surgeries} surgeries)</div></div>
        <div class="card stat"><div class="n">${Object.values(a.dot_by_indication).reduce((s, x) => s + x, 0)}</div><div class="l">Antibiotic days of therapy</div></div>
        <div class="card stat ${a.prophylaxis_over_24h ? 'alert' : ''}"><div class="n">${a.prophylaxis_over_24h}/${a.prophylaxis_total}</div><div class="l">Prophylaxis courses > 24 h</div></div>
        <div class="card stat"><div class="n">${totalCultures}</div><div class="l">Cultures reported</div></div>
        <div class="card stat"><div class="n">${r.cultures.mean_turnaround_hours ?? '—'}</div><div class="l">Mean culture turnaround (h)</div></div>
      </div>
      <div class="grid two" style="margin-top:.75rem">
        <div class="card"><h2 style="margin-top:0">Days of therapy by drug</h2>${bars(a.dot, 'drug', 'days')}</div>
        <div class="card"><h2 style="margin-top:0">Days of therapy by indication</h2>${bars(Object.entries(a.dot_by_indication).map(([k, v]) => ({ k, v })), 'k', 'v')}</div>
        <div class="card"><h2 style="margin-top:0">Organisms isolated</h2>${bars(r.cultures.organisms, 'organism', 'n')}</div>
        <div class="card"><h2 style="margin-top:0">MDRO isolates</h2>${bars(r.cultures.mdro, 'mdro', 'n')}</div>
      </div>
      <div class="card" style="margin-top:.75rem"><h2 style="margin-top:0">Export (CSV)</h2><div class="row">
        <a class="btn" href="/api/export/samples.csv">Samples & cultures</a><a class="btn" href="/api/export/antibiotics.csv">Antibiotics</a><a class="btn" href="/api/export/followups.csv">Follow-ups / SSI</a></div></div>`,
    bind(root) {
      $('#range', root).onsubmit = (e) => { e.preventDefault(); sessionStorage.setItem('rfrom', e.target.from.value); sessionStorage.setItem('rto', e.target.to.value); render(); };
    },
  };
}

// admin
async function viewAdmin() {
  if (!can()) return { html: '<div class="card">Admins only.</div>' };
  const [users, audit] = await Promise.all([get('/api/users'), get('/api/audit')]);
  return {
    html: html`<div class="row spread"><h1>Users</h1><button class="btn primary" data-act="new">+ Add user</button></div>
      <div class="card table-wrap" style="margin-top:.75rem"><table><thead><tr><th>Name</th><th>Username</th><th>Role</th><th>Status</th><th></th></tr></thead><tbody>
      ${users.map((u) => R`<tr><td>${u.name}</td><td>${u.username}</td><td>${ROLE_LABEL[u.role]}</td><td>${u.active ? tag('Active', 'green') : tag('Disabled')}</td>
        <td><button class="btn sm" data-edit="${u.id}">Edit</button></td></tr>`)}</tbody></table></div>
      <h2>Audit log</h2><div class="card table-wrap"><table><thead><tr><th>When</th><th>User</th><th>Action</th><th>Record</th></tr></thead><tbody>
      ${audit.map((x) => R`<tr><td class="small">${fmt(x.at)}</td><td>${x.user_name || '—'}</td><td>${x.action}</td><td class="small">${x.entity} ${x.entity_id ?? ''}</td></tr>`)}</tbody></table></div>`,
    bind(root) {
      const form = (u = {}) => openModal(html`<form class="stack"><h2 style="margin-top:0">${u.id ? 'Edit user' : 'Add user'}</h2><div class="form-grid">
        <div class="field"><label>Full name *</label><input name="name" required value="${u.name || ''}"></div>
        <div class="field"><label>Username *</label><input name="username" required value="${u.username || ''}" ${u.id ? 'disabled' : ''}></div>
        <div class="field"><label>Role *</label><select name="role">${options(Object.entries(ROLE_LABEL), u.role || 'nurse')}</select></div>
        <div class="field"><label>${u.id ? 'New password (optional)' : 'Password *'}</label><input name="password" type="password" minlength="8" ${u.id ? '' : 'required'} autocomplete="new-password"></div></div>
        ${u.id ? R`<label class="check"><input type="checkbox" name="active" ${u.active ? 'checked' : ''}> Active</label>` : ''}
        <div class="small muted">Roles: Microbiology lab enters culture reports; Doctor / Infection control manage antibiotics; everyone can record samples, photos and follow-ups.</div>
        <div class="error"></div><div class="form-actions"><button class="btn" data-close>Cancel</button><button class="btn primary" type="submit">Save</button></div></form>`, (dlg) => {
        bindForm($('form', dlg), async (d) => {
          if (u.id) { if (!d.password) delete d.password; await api('PATCH', `/api/users/${u.id}`, d); } else await post('/api/users', d);
          closeModal(); render();
        });
      });
      $('[data-act=new]', root).onclick = () => form();
      $$('[data-edit]', root).forEach((b) => { b.onclick = () => form(users.find((u) => u.id === Number(b.dataset.edit))); });
    },
  };
}

async function viewAccount() {
  const push = await pushStatus().catch(() => 'unsupported');
  return {
    html: html`<h1>${state.me.name}</h1><div class="muted">${state.me.username} · ${ROLE_LABEL[state.me.role]}</div>
      <div class="card" style="margin-top:1rem"><h2 style="margin-top:0">Notifications on this device</h2>
        <div class="row spread"><span>${{ on: 'On', off: 'Off', blocked: 'Blocked in browser settings', unsupported: 'Not supported in this browser (on iPhone: Share → Add to Home Screen, then open from there)' }[push]}</span>
        ${push === 'on' ? R`<button class="btn" data-act="pushoff">Turn off</button>` : push === 'off' ? R`<button class="btn primary" data-act="push">Turn on</button>` : ''}</div></div>
      <form class="card stack" id="pw"><h2 style="margin-top:0">Change password</h2>
        <div class="form-grid"><div class="field"><label>Current password</label><input name="current" type="password" required autocomplete="current-password"></div>
        <div class="field"><label>New password</label><input name="next" type="password" minlength="8" required autocomplete="new-password"></div></div>
        <div class="error"></div><div class="form-actions"><button class="btn primary" type="submit">Change password</button></div></form>
      <div class="card"><button class="btn danger" data-act="logout">Sign out</button></div>`,
    bind(root) {
      const on = $('[data-act=push]', root); if (on) on.onclick = () => enablePush().then(render).catch(fail);
      const off = $('[data-act=pushoff]', root); if (off) off.onclick = () => disablePush().then(render).catch(fail);
      bindForm($('#pw', root), async (d) => { await post('/api/me/password', d); toast('Password changed'); $('#pw', root).reset(); });
      $('[data-act=logout]', root).onclick = async () => { await post('/api/logout'); state.me = null; state.es?.close(); go('#/login'); };
    },
  };
}

// photo viewer close
$('#viewer .viewer-close').onclick = () => $('#viewer').close();
$('#viewer').onclick = (e) => { if (e.target.id === 'viewer') $('#viewer').close(); };
$('#modal').addEventListener('click', (e) => { if (e.target.id === 'modal') closeModal(); });

if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
render();
