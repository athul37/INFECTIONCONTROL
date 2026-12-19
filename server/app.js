'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const express = require('express');
const multer = require('multer');

const { tx } = require('./db');
const auth = require('./auth');
const { localDate, addDays, daysBetween, isDate, toIso, HttpError, required, oneOf, str } = require('./util');

const ROLES = ['admin', 'icn', 'doctor', 'nurse', 'lab'];
const SAMPLE_RESULTS = ['no_growth', 'growth', 'contaminant', 'mixed'];
const PHOTO_CATEGORIES = ['pre_op', 'intra_op', 'wound'];
const WOUND_STATUSES = ['healthy', 'erythema', 'discharge', 'dehiscence', 'ssi_suspected'];
const INDICATIONS = ['prophylaxis', 'empirical', 'definitive'];
const REVIEW_DECISIONS = ['continue', 'de_escalate', 'escalate', 'iv_to_oral', 'stop'];
const FOLLOWUP_TYPES = ['wound_check', 'ssi_surveillance', 'antibiotic_review', 'culture_review', 'other'];
const DEFAULT_REVIEW_HOURS = { prophylaxis: 24, empirical: 48, definitive: 72 };
const WOUND_LABEL = {
  healthy: 'Healthy', erythema: 'Erythema', discharge: 'Discharge',
  dehiscence: 'Dehiscence', ssi_suspected: 'SSI suspected',
};

const fmtTime = (iso) => new Date(iso).toLocaleString('en-GB', {
  day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit',
});

function createApp({ db, notifier, dataDir, secureCookies = false }) {
  const app = express();
  const uploadDir = path.join(dataDir, 'uploads');
  fs.mkdirSync(uploadDir, { recursive: true });

  app.disable('x-powered-by');
  app.use((req, res, next) => {
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('Referrer-Policy', 'no-referrer');
    res.set('X-Frame-Options', 'DENY');
    next();
  });
  app.use(express.json({ limit: '1mb' }));

  const audit = (user, action, entity, id, detail) => db.prepare(
    'INSERT INTO audit_log (user_id, action, entity, entity_id, detail) VALUES (?, ?, ?, ?, ?)',
  ).run(user?.id ?? null, action, entity, id ?? null, detail ? JSON.stringify(detail) : null);

  // ---------- auth ----------
  const requireUser = (req, res, next) => {
    const user = auth.userFromRequest(db, req);
    if (!user) return res.status(401).json({ error: 'Not signed in' });
    req.user = user;
    next();
  };
  const allow = (...roles) => (req, res, next) => {
    if (req.user.role === 'admin' || roles.includes(req.user.role)) return next();
    res.status(403).json({ error: `Only ${roles.join(', ')} users can do this` });
  };

  app.post('/api/login', (req, res) => {
    const { username, password } = req.body || {};
    const u = db.prepare('SELECT * FROM users WHERE username = ? AND active = 1').get(String(username || ''));
    if (!u || !auth.verifyPassword(String(password || ''), u.password_hash)) {
      return res.status(401).json({ error: 'Wrong username or password' });
    }
    const { token, expires } = auth.createSession(db, u.id);
    db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(new Date().toISOString());
    audit(u, 'login', 'user', u.id);
    res.set('Set-Cookie', auth.sessionCookie(token, expires, secureCookies));
    res.json({ id: u.id, username: u.username, name: u.name, role: u.role });
  });

  app.use('/api', requireUser);

  app.post('/api/logout', (req, res) => {
    db.prepare('DELETE FROM sessions WHERE token = ?').run(req.user.token);
    res.set('Set-Cookie', auth.sessionCookie('', null, secureCookies));
    res.json({ ok: true });
  });

  app.get('/api/me', (req, res) => {
    const { token, ...user } = req.user;
    res.json(user);
  });

  app.post('/api/me/password', (req, res) => {
    const { current, next: pw } = req.body || {};
    const u = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
    if (!auth.verifyPassword(String(current || ''), u.password_hash)) throw new HttpError(400, 'Current password is wrong');
    if (!pw || String(pw).length < 8) throw new HttpError(400, 'New password must be at least 8 characters');
    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(auth.hashPassword(String(pw)), u.id);
    db.prepare('DELETE FROM sessions WHERE user_id = ? AND token != ?').run(u.id, req.user.token);
    audit(req.user, 'change_password', 'user', u.id);
    res.json({ ok: true });
  });

  // ---------- users (admin) ----------
  app.get('/api/users', allow('admin'), (req, res) => {
    res.json(db.prepare('SELECT id, username, name, role, active, created_at FROM users ORDER BY name').all());
  });

  app.post('/api/users', allow('admin'), (req, res) => {
    const b = req.body || {};
    required(b, ['username', 'name', 'role', 'password']);
    oneOf(b.role, ROLES, 'role');
    if (String(b.password).length < 8) throw new HttpError(400, 'Password must be at least 8 characters');
    try {
      const r = db.prepare('INSERT INTO users (username, name, role, password_hash) VALUES (?, ?, ?, ?)')
        .run(str(b.username), str(b.name), b.role, auth.hashPassword(String(b.password)));
      audit(req.user, 'create', 'user', Number(r.lastInsertRowid), { username: b.username, role: b.role });
      res.status(201).json({ id: Number(r.lastInsertRowid) });
    } catch (err) {
      if (/UNIQUE/.test(err.message)) throw new HttpError(409, 'That username is taken');
      throw err;
    }
  });

  app.patch('/api/users/:id', allow('admin'), (req, res) => {
    const id = Number(req.params.id);
    const u = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
    if (!u) throw new HttpError(404, 'User not found');
    const b = req.body || {};
    if (b.role !== undefined) oneOf(b.role, ROLES, 'role');
    if (b.password !== undefined && String(b.password).length < 8) throw new HttpError(400, 'Password must be at least 8 characters');
    if (id === req.user.id && (b.active === false || (b.role && b.role !== 'admin'))) {
      throw new HttpError(400, 'You cannot deactivate or demote your own account');
    }
    db.prepare('UPDATE users SET name = ?, role = ?, active = ? WHERE id = ?').run(
      str(b.name) ?? u.name, b.role ?? u.role, b.active === undefined ? u.active : (b.active ? 1 : 0), id);
    if (b.password) db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(auth.hashPassword(String(b.password)), id);
    if (b.active === false || b.password) db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
    audit(req.user, 'update', 'user', id, { role: b.role, active: b.active, password_reset: !!b.password });
    res.json({ ok: true });
  });

  // ---------- live notifications ----------
  app.get('/api/events', (req, res) => {
    res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
    res.flushHeaders();
    res.write('retry: 5000\n\n');
    const remove = notifier.addClient(res, req.user);
    req.on('close', remove);
  });

  app.get('/api/push/key', (req, res) => res.json({ publicKey: notifier.vapid.publicKey }));

  app.post('/api/push/subscribe', (req, res) => {
    const sub = req.body || {};
    if (!sub.endpoint || !sub.keys?.p256dh || !sub.keys?.auth) throw new HttpError(400, 'Invalid subscription');
    db.prepare(`INSERT INTO push_subscriptions (user_id, endpoint, keys) VALUES (?, ?, ?)
      ON CONFLICT(endpoint) DO UPDATE SET user_id = excluded.user_id, keys = excluded.keys`)
      .run(req.user.id, sub.endpoint, JSON.stringify(sub.keys));
    res.json({ ok: true });
  });

  app.post('/api/push/unsubscribe', (req, res) => {
    db.prepare('DELETE FROM push_subscriptions WHERE endpoint = ? AND user_id = ?').run(String(req.body?.endpoint || ''), req.user.id);
    res.json({ ok: true });
  });

  const visibleNotifications = `
    (n.target_roles IS NULL OR ? = 'admin' OR (',' || n.target_roles || ',') LIKE '%,' || ? || ',%')`;

  app.get('/api/notifications', (req, res) => {
    const limit = Math.min(Number(req.query.limit) || 50, 200);
    const unreadOnly = req.query.unread === '1';
    const rows = db.prepare(`
      SELECT n.*, (r.user_id IS NOT NULL) AS read, p.name AS patient_name, p.mrn
      FROM notifications n
      LEFT JOIN notification_reads r ON r.notification_id = n.id AND r.user_id = ?
      LEFT JOIN patients p ON p.id = n.patient_id
      WHERE ${visibleNotifications} ${unreadOnly ? 'AND r.user_id IS NULL' : ''}
      ORDER BY n.id DESC LIMIT ?`).all(req.user.id, req.user.role, req.user.role, limit);
    const unread = db.prepare(`
      SELECT COUNT(*) AS n FROM notifications n
      LEFT JOIN notification_reads r ON r.notification_id = n.id AND r.user_id = ?
      WHERE r.user_id IS NULL AND ${visibleNotifications}`).get(req.user.id, req.user.role, req.user.role).n;
    res.json({ unread, items: rows.map((r) => ({ ...r, read: !!r.read })) });
  });

  app.post('/api/notifications/:id/read', (req, res) => {
    db.prepare('INSERT OR IGNORE INTO notification_reads (notification_id, user_id) VALUES (?, ?)')
      .run(Number(req.params.id), req.user.id);
    res.json({ ok: true });
  });

  app.post('/api/notifications/read-all', (req, res) => {
    db.prepare(`INSERT OR IGNORE INTO notification_reads (notification_id, user_id)
      SELECT n.id, ? FROM notifications n WHERE ${visibleNotifications}`).run(req.user.id, req.user.role, req.user.role);
    res.json({ ok: true });
  });

  // ---------- patients ----------
  const getPatient = (id) => {
    const p = db.prepare('SELECT * FROM patients WHERE id = ?').get(Number(id));
    if (!p) throw new HttpError(404, 'Patient not found');
    return p;
  };

  /** Standard SSI surveillance schedule after surgery (CDC/NHSN: 30 days, 90 days with implant). */
  function scheduleSsiFollowups(patient) {
    if (!patient.surgery_date) return;
    db.prepare("UPDATE followups SET status = 'cancelled' WHERE patient_id = ? AND auto = 1 AND status = 'pending'").run(patient.id);
    const plan = [
      [3, 'wound_check', 'Wound check – POD 3'],
      [7, 'wound_check', 'Wound check – POD 7'],
      [14, 'wound_check', 'Wound check / suture removal – POD 14'],
      [30, 'ssi_surveillance', 'SSI surveillance – 30 days'],
    ];
    if (patient.implant) plan.push([90, 'ssi_surveillance', 'SSI surveillance – 90 days (implant)']);
    const ins = db.prepare('INSERT INTO followups (patient_id, type, title, due_date, auto) VALUES (?, ?, ?, ?, 1)');
    for (const [days, type, title] of plan) ins.run(patient.id, type, title, addDays(patient.surgery_date, days));
  }

  function patientFields(b, existing = {}) {
    const pick = (k) => (b[k] !== undefined ? str(b[k]) : existing[k] ?? null);
    const surgery = pick('surgery_date');
    if (surgery && !isDate(surgery)) throw new HttpError(400, 'surgery_date must be YYYY-MM-DD');
    const status = oneOf(pick('status') || 'admitted', ['admitted', 'discharged', 'deceased'], 'status');
    return {
      mrn: pick('mrn'), name: pick('name'),
      age: b.age !== undefined ? (b.age === '' || b.age === null ? null : Number(b.age)) : existing.age ?? null,
      sex: pick('sex'), ward: pick('ward'), bed: pick('bed'), consultant: pick('consultant'),
      diagnosis: pick('diagnosis'), procedure_name: pick('procedure_name'), surgery_date: surgery,
      implant: b.implant !== undefined ? (b.implant ? 1 : 0) : existing.implant ?? 0,
      wound_class: pick('wound_class'), admitted_at: pick('admitted_at'), discharged_at: pick('discharged_at'),
      status, isolation: pick('isolation'),
    };
  }

  app.get('/api/patients', (req, res) => {
    const q = `%${String(req.query.q || '').trim()}%`;
    const status = req.query.status || 'admitted';
    const rows = db.prepare(`
      SELECT p.*,
        (SELECT COUNT(*) FROM samples s WHERE s.patient_id = p.id AND s.status != 'reported') AS pending_samples,
        (SELECT COUNT(*) FROM antibiotics a WHERE a.patient_id = p.id AND a.status = 'active') AS active_antibiotics,
        (SELECT COUNT(*) FROM followups f WHERE f.patient_id = p.id AND f.status = 'pending' AND f.due_date <= ?) AS due_followups,
        (SELECT MAX(s.mdro) FROM samples s WHERE s.patient_id = p.id AND s.mdro IS NOT NULL AND s.mdro != '') AS mdro
      FROM patients p
      WHERE (p.name LIKE ? OR p.mrn LIKE ? OR IFNULL(p.ward,'') LIKE ?) AND (? = 'all' OR p.status = ?)
      ORDER BY p.created_at DESC LIMIT 300`).all(localDate(), q, q, q, status, status);
    res.json(rows);
  });

  app.post('/api/patients', (req, res) => {
    const b = req.body || {};
    required(b, ['mrn', 'name']);
    const f = patientFields(b);
    const id = tx(db, () => {
      let r;
      try {
        r = db.prepare(`INSERT INTO patients (mrn, name, age, sex, ward, bed, consultant, diagnosis, procedure_name,
          surgery_date, implant, wound_class, admitted_at, discharged_at, status, isolation, created_by)
          VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
          f.mrn, f.name, f.age, f.sex, f.ward, f.bed, f.consultant, f.diagnosis, f.procedure_name,
          f.surgery_date, f.implant, f.wound_class, f.admitted_at || localDate(), f.discharged_at, f.status, f.isolation, req.user.id);
      } catch (err) {
        if (/UNIQUE/.test(err.message)) throw new HttpError(409, `A patient with MRN ${f.mrn} already exists`);
        throw err;
      }
      const pid = Number(r.lastInsertRowid);
      scheduleSsiFollowups({ id: pid, ...f });
      return pid;
    });
    audit(req.user, 'create', 'patient', id, { mrn: f.mrn });
    res.status(201).json({ id });
  });

  app.get('/api/patients/:id', (req, res) => {
    const p = getPatient(req.params.id);
    const today = localDate();
    const samples = db.prepare(`
      SELECT s.*, uc.name AS collected_by_name, ur.name AS reported_by_name
      FROM samples s LEFT JOIN users uc ON uc.id = s.collected_by LEFT JOIN users ur ON ur.id = s.reported_by
      WHERE s.patient_id = ? ORDER BY s.collected_at DESC`).all(p.id).map(parseSample);
    const photos = db.prepare(`
      SELECT ph.id, ph.category, ph.taken_at, ph.notes, ph.wound_status, ph.created_at, u.name AS uploaded_by_name
      FROM photos ph LEFT JOIN users u ON u.id = ph.uploaded_by WHERE ph.patient_id = ? ORDER BY ph.taken_at`).all(p.id)
      .map((ph) => ({ ...ph, pod: p.surgery_date ? daysBetween(p.surgery_date, localDate(new Date(ph.taken_at))) : null }));
    const antibiotics = db.prepare('SELECT * FROM antibiotics WHERE patient_id = ? ORDER BY status, start_at DESC').all(p.id)
      .map((a) => withAbxDays(a, today));
    const reviews = db.prepare(`
      SELECT r.*, u.name AS reviewed_by_name FROM antibiotic_reviews r
      JOIN antibiotics a ON a.id = r.antibiotic_id LEFT JOIN users u ON u.id = r.reviewed_by
      WHERE a.patient_id = ? ORDER BY r.reviewed_at DESC`).all(p.id);
    for (const a of antibiotics) a.reviews = reviews.filter((r) => r.antibiotic_id === a.id);
    const followups = db.prepare(`
      SELECT f.*, u.name AS done_by_name FROM followups f LEFT JOIN users u ON u.id = f.done_by
      WHERE f.patient_id = ? AND f.status != 'cancelled' ORDER BY f.due_date`).all(p.id);
    res.json({
      ...p, pod: p.surgery_date ? daysBetween(p.surgery_date, today) : null,
      samples, photos, antibiotics, followups,
    });
  });

  app.patch('/api/patients/:id', (req, res) => {
    const p = getPatient(req.params.id);
    const f = patientFields(req.body || {}, p);
    if (!f.mrn || !f.name) throw new HttpError(400, 'MRN and name are required');
    if (f.status === 'discharged' && !f.discharged_at) f.discharged_at = localDate();
    tx(db, () => {
      try {
        db.prepare(`UPDATE patients SET mrn=?, name=?, age=?, sex=?, ward=?, bed=?, consultant=?, diagnosis=?,
          procedure_name=?, surgery_date=?, implant=?, wound_class=?, admitted_at=?, discharged_at=?, status=?, isolation=?
          WHERE id = ?`).run(f.mrn, f.name, f.age, f.sex, f.ward, f.bed, f.consultant, f.diagnosis, f.procedure_name,
          f.surgery_date, f.implant, f.wound_class, f.admitted_at, f.discharged_at, f.status, f.isolation, p.id);
      } catch (err) {
        if (/UNIQUE/.test(err.message)) throw new HttpError(409, `A patient with MRN ${f.mrn} already exists`);
        throw err;
      }
      if (f.surgery_date !== p.surgery_date || f.implant !== p.implant) scheduleSsiFollowups({ id: p.id, ...f });
    });
    audit(req.user, 'update', 'patient', p.id);
    res.json({ ok: true });
  });

  // ---------- samples & cultures ----------
  function parseSample(s) {
    return { ...s, sensitivity: s.sensitivity ? JSON.parse(s.sensitivity) : [] };
  }

  app.get('/api/samples', (req, res) => {
    const status = req.query.status || 'pending';
    const where = {
      pending: "s.status != 'reported'",
      reported: "s.status = 'reported'",
      all: '1=1',
    }[status] || "s.status != 'reported'";
    const rows = db.prepare(`
      SELECT s.*, p.name AS patient_name, p.mrn, p.ward, uc.name AS collected_by_name
      FROM samples s JOIN patients p ON p.id = s.patient_id LEFT JOIN users uc ON uc.id = s.collected_by
      WHERE ${where} ORDER BY ${status === 'reported' ? 's.reported_at' : 's.collected_at'} DESC LIMIT 300`).all();
    res.json(rows.map(parseSample));
  });

  app.post('/api/samples', (req, res) => {
    const b = req.body || {};
    required(b, ['patient_id', 'sample_type', 'source_site']);
    const p = getPatient(b.patient_id);
    const collectedAt = toIso(b.collected_at) || new Date().toISOString();
    const location = str(b.location) || p.ward;
    const r = db.prepare(`INSERT INTO samples (patient_id, sample_type, source_site, location, collected_at, collected_by, notes)
      VALUES (?, ?, ?, ?, ?, ?, ?)`).run(p.id, str(b.sample_type), str(b.source_site), location, collectedAt, req.user.id, str(b.notes));
    const id = Number(r.lastInsertRowid);
    audit(req.user, 'create', 'sample', id);
    notifier.send({
      type: 'sample_collected',
      title: `Sample collected: ${str(b.sample_type)} – ${str(b.source_site)}`,
      body: `${p.name} (${p.mrn})${location ? ' · ' + location : ''} · collected ${fmtTime(collectedAt)} by ${req.user.name}`,
      patientId: p.id, link: `#/patients/${p.id}/samples`,
    });
    res.status(201).json({ id });
  });

  const getSample = (id) => {
    const s = db.prepare('SELECT * FROM samples WHERE id = ?').get(Number(id));
    if (!s) throw new HttpError(404, 'Sample not found');
    return s;
  };

  app.post('/api/samples/:id/receive', allow('lab', 'icn'), (req, res) => {
    const s = getSample(req.params.id);
    if (s.status !== 'collected') throw new HttpError(400, 'Sample is already received');
    db.prepare("UPDATE samples SET status = 'in_lab', lab_no = ?, received_at = ?, received_by = ? WHERE id = ?")
      .run(str(req.body?.lab_no), new Date().toISOString(), req.user.id, s.id);
    audit(req.user, 'receive', 'sample', s.id);
    res.json({ ok: true });
  });

  app.post('/api/samples/:id/report', allow('lab', 'icn'), (req, res) => {
    const s = getSample(req.params.id);
    const b = req.body || {};
    required(b, ['result']);
    oneOf(b.result, SAMPLE_RESULTS, 'result');
    if (b.result === 'growth') required(b, ['organism']);
    const sensitivity = Array.isArray(b.sensitivity) ? b.sensitivity
      .filter((x) => x && str(x.antibiotic) && ['S', 'I', 'R'].includes(x.result))
      .map((x) => ({ antibiotic: str(x.antibiotic), result: x.result })) : [];
    const mdro = str(b.mdro);
    const now = new Date().toISOString();
    const p = getPatient(s.patient_id);
    const wasReported = s.status === 'reported';

    tx(db, () => {
      db.prepare(`UPDATE samples SET status = 'reported', result = ?, organism = ?, colony_count = ?, mdro = ?,
        sensitivity = ?, report_notes = ?, lab_no = COALESCE(?, lab_no), reported_at = ?, reported_by = ?,
        received_at = COALESCE(received_at, ?), received_by = COALESCE(received_by, ?) WHERE id = ?`).run(
        b.result, str(b.organism), str(b.colony_count), mdro, JSON.stringify(sensitivity), str(b.report_notes),
        str(b.lab_no), now, req.user.id, now, req.user.id, s.id);
      if (mdro && !p.isolation) {
        db.prepare('UPDATE patients SET isolation = ? WHERE id = ?').run(`Contact precautions (${mdro})`, p.id);
      }
      if (b.result === 'growth' || b.result === 'mixed') {
        db.prepare("INSERT INTO followups (patient_id, type, title, due_date) VALUES (?, 'culture_review', ?, ?)")
          .run(p.id, `Review culture (${str(b.organism) || 'growth'}) & antibiotics`, localDate());
      }
    });
    audit(req.user, wasReported ? 'amend_report' : 'report', 'sample', s.id);

    const resultText = {
      no_growth: 'No growth', contaminant: 'Probable contaminant',
      growth: `Growth: ${str(b.organism)}${str(b.colony_count) ? ' (' + str(b.colony_count) + ')' : ''}`,
      mixed: `Mixed growth${str(b.organism) ? ': ' + str(b.organism) : ''}`,
    }[b.result];
    notifier.send({
      type: 'culture_ready', priority: b.result === 'growth' ? 'high' : 'normal',
      title: `${wasReported ? 'Amended culture report' : 'Culture report ready'}: ${s.sample_type} – ${s.source_site}`,
      body: `${p.name} (${p.mrn})${p.ward ? ' · ' + p.ward : ''} · ${resultText}`,
      patientId: p.id, link: `#/patients/${p.id}/samples`,
    });
    if (mdro) {
      notifier.send({
        type: 'mdro_alert', priority: 'high',
        title: `MDRO alert: ${mdro} – ${p.name}`,
        body: `${str(b.organism) || 'Organism'} (${mdro}) in ${s.sample_type} from ${s.source_site}. ${p.ward || ''} ${p.bed ? 'bed ' + p.bed : ''}. Start contact precautions / isolation.`,
        patientId: p.id, link: `#/patients/${p.id}/samples`,
      });
    }
    // Bug–drug mismatch: patient is on an antibiotic the organism is resistant to.
    const active = db.prepare("SELECT * FROM antibiotics WHERE patient_id = ? AND status = 'active'").all(p.id);
    for (const a of active) {
      const match = sensitivity.find((x) => drugMatches(x.antibiotic, a.drug));
      if (match?.result === 'R') {
        notifier.send({
          type: 'resistance_mismatch', priority: 'high',
          title: `Resistant to current antibiotic: ${a.drug}`,
          body: `${p.name} (${p.mrn}) is on ${a.drug}, but ${str(b.organism) || 'the isolate'} is RESISTANT. Change therapy.`,
          patientId: p.id, link: `#/patients/${p.id}/antibiotics`, roles: ['doctor', 'icn'],
        });
      }
    }
    if (active.length && b.result === 'no_growth') {
      notifier.send({
        type: 'culture_negative', title: `Culture negative – review antibiotics`,
        body: `${p.name} (${p.mrn}) has no growth on ${s.sample_type}, still on ${active.map((a) => a.drug).join(', ')}. Consider stopping.`,
        patientId: p.id, link: `#/patients/${p.id}/antibiotics`, roles: ['doctor', 'icn'],
      });
    }
    res.json({ ok: true });
  });

  // ---------- photos ----------
  const upload = multer({
    storage: multer.diskStorage({
      destination: uploadDir,
      filename: (req, file, cb) => cb(null, crypto.randomBytes(16).toString('hex')),
    }),
    limits: { fileSize: 20 * 1024 * 1024, files: 10 },
    fileFilter: (req, file, cb) => cb(null, /^image\/(jpeg|png|webp|heic|heif)$/.test(file.mimetype)),
  });

  app.post('/api/photos', upload.array('photos', 10), (req, res) => {
    const files = req.files || [];
    const cleanup = () => files.forEach((f) => fs.rm(f.path, { force: true }, () => {}));
    try {
      const b = req.body || {};
      if (!files.length) throw new HttpError(400, 'No image uploaded (JPEG, PNG, WebP or HEIC)');
      required(b, ['patient_id', 'category']);
      oneOf(b.category, PHOTO_CATEGORIES, 'category');
      const woundStatus = oneOf(str(b.wound_status), WOUND_STATUSES, 'wound_status');
      const p = getPatient(b.patient_id);
      const takenAt = toIso(b.taken_at) || new Date().toISOString();
      const ins = db.prepare(`INSERT INTO photos (patient_id, category, taken_at, file, mime, notes, wound_status, uploaded_by)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
      const ids = tx(db, () => files.map((f) => Number(ins.run(p.id, b.category, takenAt, f.filename, f.mimetype,
        str(b.notes), b.category === 'wound' ? woundStatus : null, req.user.id).lastInsertRowid)));
      audit(req.user, 'upload', 'photo', ids[0], { count: ids.length, category: b.category });
      if (b.category === 'wound' && ['discharge', 'dehiscence', 'ssi_suspected'].includes(woundStatus)) {
        const pod = p.surgery_date ? daysBetween(p.surgery_date, localDate(new Date(takenAt))) : null;
        notifier.send({
          type: 'wound_alert', priority: 'high',
          title: `Wound concern: ${WOUND_LABEL[woundStatus]} – ${p.name}`,
          body: `${p.name} (${p.mrn})${p.procedure_name ? ' · ' + p.procedure_name : ''}${pod != null ? ' · POD ' + pod : ''}. Reported by ${req.user.name}.`,
          patientId: p.id, link: `#/patients/${p.id}/photos`, roles: ['doctor', 'icn'],
        });
      }
      res.status(201).json({ ids });
    } catch (err) {
      cleanup();
      throw err;
    }
  });

  app.get('/api/photos/:id/file', (req, res) => {
    const ph = db.prepare('SELECT file, mime FROM photos WHERE id = ?').get(Number(req.params.id));
    if (!ph) throw new HttpError(404, 'Photo not found');
    res.set('Cache-Control', 'private, max-age=86400');
    res.type(ph.mime).sendFile(path.join(uploadDir, path.basename(ph.file)));
  });

  app.delete('/api/photos/:id', (req, res) => {
    const ph = db.prepare('SELECT * FROM photos WHERE id = ?').get(Number(req.params.id));
    if (!ph) throw new HttpError(404, 'Photo not found');
    if (req.user.role !== 'admin' && ph.uploaded_by !== req.user.id) throw new HttpError(403, 'Only the uploader or an admin can delete a photo');
    db.prepare('DELETE FROM photos WHERE id = ?').run(ph.id);
    fs.rm(path.join(uploadDir, path.basename(ph.file)), { force: true }, () => {});
    audit(req.user, 'delete', 'photo', ph.id, { patient_id: ph.patient_id });
    res.json({ ok: true });
  });

  // ---------- antibiotics ----------
  function withAbxDays(a, today = localDate()) {
    const end = a.status === 'stopped' && a.stopped_at ? localDate(new Date(a.stopped_at)) : today;
    const day = daysBetween(localDate(new Date(a.start_at)), end) + 1;
    return {
      ...a, day,
      review_due: a.status === 'active' && a.next_review_at && a.next_review_at <= new Date().toISOString(),
      course_exceeded: a.status === 'active' && a.planned_days != null && day > a.planned_days,
    };
  }

  app.get('/api/antibiotics', (req, res) => {
    const status = req.query.status === 'stopped' ? 'stopped' : req.query.status === 'all' ? null : 'active';
    const rows = db.prepare(`
      SELECT a.*, p.name AS patient_name, p.mrn, p.ward, p.bed FROM antibiotics a JOIN patients p ON p.id = a.patient_id
      WHERE (? IS NULL OR a.status = ?) ORDER BY a.next_review_at IS NULL, a.next_review_at, a.start_at DESC LIMIT 500`)
      .all(status, status);
    res.json(rows.map((a) => withAbxDays(a)));
  });

  app.post('/api/antibiotics', allow('doctor', 'icn'), (req, res) => {
    const b = req.body || {};
    required(b, ['patient_id', 'drug', 'indication']);
    oneOf(b.indication, INDICATIONS, 'indication');
    const p = getPatient(b.patient_id);
    const start = toIso(b.start_at) || new Date().toISOString();
    const reviewHours = b.review_hours != null && b.review_hours !== '' ? Number(b.review_hours) : DEFAULT_REVIEW_HOURS[b.indication];
    const nextReview = reviewHours > 0 ? new Date(new Date(start).getTime() + reviewHours * 3600e3).toISOString() : null;
    const planned = b.planned_days != null && b.planned_days !== '' ? Number(b.planned_days) : null;
    const r = db.prepare(`INSERT INTO antibiotics (patient_id, drug, dose, route, frequency, indication, start_at, planned_days,
      next_review_at, sample_id, prescribed_by, notes, created_by) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      p.id, str(b.drug), str(b.dose), str(b.route), str(b.frequency), b.indication, start, planned, nextReview,
      b.sample_id ? Number(b.sample_id) : null, str(b.prescribed_by) || req.user.name, str(b.notes), req.user.id);
    const id = Number(r.lastInsertRowid);
    audit(req.user, 'start', 'antibiotic', id, { drug: b.drug });
    notifier.send({
      type: 'antibiotic_started', title: `Antibiotic started: ${str(b.drug)}`,
      body: `${p.name} (${p.mrn}) · ${b.indication}${str(b.dose) ? ' · ' + str(b.dose) : ''}${str(b.route) ? ' ' + str(b.route) : ''}${str(b.frequency) ? ' ' + str(b.frequency) : ''}${nextReview ? ' · review ' + fmtTime(nextReview) : ''}`,
      patientId: p.id, link: `#/patients/${p.id}/antibiotics`, roles: ['icn'],
    });
    res.status(201).json({ id });
  });

  app.post('/api/antibiotics/:id/review', allow('doctor', 'icn'), (req, res) => {
    const a = db.prepare('SELECT * FROM antibiotics WHERE id = ?').get(Number(req.params.id));
    if (!a) throw new HttpError(404, 'Antibiotic not found');
    if (a.status !== 'active') throw new HttpError(400, 'This antibiotic is already stopped');
    const b = req.body || {};
    required(b, ['decision']);
    oneOf(b.decision, REVIEW_DECISIONS, 'decision');
    const now = new Date();
    tx(db, () => {
      db.prepare('INSERT INTO antibiotic_reviews (antibiotic_id, reviewed_by, decision, notes) VALUES (?, ?, ?, ?)')
        .run(a.id, req.user.id, b.decision, str(b.notes));
      if (b.decision === 'stop' || b.decision === 'de_escalate' || b.decision === 'escalate' || b.decision === 'iv_to_oral') {
        // The current order ends; a replacement (if any) is entered as a new antibiotic.
        db.prepare("UPDATE antibiotics SET status = 'stopped', stopped_at = ?, stop_reason = ?, next_review_at = NULL WHERE id = ?")
          .run(now.toISOString(), b.decision + (str(b.notes) ? ': ' + str(b.notes) : ''), a.id);
      } else {
        const hours = Number(b.next_review_hours) > 0 ? Number(b.next_review_hours) : 48;
        const planned = b.planned_days != null && b.planned_days !== '' ? Number(b.planned_days) : a.planned_days;
        db.prepare('UPDATE antibiotics SET next_review_at = ?, planned_days = ? WHERE id = ?')
          .run(new Date(now.getTime() + hours * 3600e3).toISOString(), planned, a.id);
      }
    });
    audit(req.user, 'review', 'antibiotic', a.id, { decision: b.decision });
    res.json({ ok: true });
  });

  app.post('/api/antibiotics/:id/stop', allow('doctor', 'icn'), (req, res) => {
    const a = db.prepare('SELECT * FROM antibiotics WHERE id = ?').get(Number(req.params.id));
    if (!a) throw new HttpError(404, 'Antibiotic not found');
    if (a.status !== 'active') throw new HttpError(400, 'Already stopped');
    db.prepare("UPDATE antibiotics SET status = 'stopped', stopped_at = ?, stop_reason = ?, next_review_at = NULL WHERE id = ?")
      .run(new Date().toISOString(), str(req.body?.reason) || 'Stopped', a.id);
    audit(req.user, 'stop', 'antibiotic', a.id);
    res.json({ ok: true });
  });

  // ---------- follow-ups ----------
  app.get('/api/followups', (req, res) => {
    const scope = req.query.scope || 'due';
    const today = localDate();
    const where = {
      due: `f.status = 'pending' AND f.due_date <= '${addDays(today, 0)}'`,
      week: `f.status = 'pending' AND f.due_date <= '${addDays(today, 7)}'`,
      pending: "f.status = 'pending'",
      done: "f.status = 'done'",
    }[scope] || "f.status = 'pending'";
    const rows = db.prepare(`
      SELECT f.*, p.name AS patient_name, p.mrn, p.ward, p.bed, p.procedure_name, p.surgery_date, p.status AS patient_status
      FROM followups f JOIN patients p ON p.id = f.patient_id
      WHERE ${where} ORDER BY ${scope === 'done' ? 'f.done_at DESC' : 'f.due_date'} LIMIT 500`).all();
    res.json(rows.map((f) => ({ ...f, overdue: f.status === 'pending' && f.due_date < today })));
  });

  app.post('/api/followups', (req, res) => {
    const b = req.body || {};
    required(b, ['patient_id', 'title', 'due_date']);
    if (!isDate(b.due_date)) throw new HttpError(400, 'due_date must be YYYY-MM-DD');
    const type = oneOf(b.type || 'other', FOLLOWUP_TYPES, 'type');
    const p = getPatient(b.patient_id);
    const r = db.prepare('INSERT INTO followups (patient_id, type, title, due_date, notes) VALUES (?, ?, ?, ?, ?)')
      .run(p.id, type, str(b.title), b.due_date, str(b.notes));
    audit(req.user, 'create', 'followup', Number(r.lastInsertRowid));
    res.status(201).json({ id: Number(r.lastInsertRowid) });
  });

  app.post('/api/followups/:id/complete', (req, res) => {
    const f = db.prepare('SELECT f.*, p.name, p.mrn FROM followups f JOIN patients p ON p.id = f.patient_id WHERE f.id = ?')
      .get(Number(req.params.id));
    if (!f) throw new HttpError(404, 'Follow-up not found');
    const b = req.body || {};
    const ssi = b.ssi_detected === true ? 1 : b.ssi_detected === false ? 0 : null;
    db.prepare("UPDATE followups SET status = 'done', outcome = ?, ssi_detected = ?, done_at = ?, done_by = ? WHERE id = ?")
      .run(str(b.outcome), ssi, new Date().toISOString(), req.user.id, f.id);
    audit(req.user, 'complete', 'followup', f.id, { ssi_detected: ssi });
    if (ssi === 1) {
      notifier.send({
        type: 'ssi_detected', priority: 'high', title: `SSI recorded: ${f.name}`,
        body: `${f.name} (${f.mrn}) – ${f.title}. ${str(b.outcome) || ''}`,
        patientId: f.patient_id, link: `#/patients/${f.patient_id}/followups`, roles: ['icn', 'doctor'],
      });
    }
    res.json({ ok: true });
  });

  app.post('/api/followups/:id/cancel', (req, res) => {
    db.prepare("UPDATE followups SET status = 'cancelled' WHERE id = ? AND status = 'pending'").run(Number(req.params.id));
    audit(req.user, 'cancel', 'followup', Number(req.params.id));
    res.json({ ok: true });
  });

  // ---------- dashboard & reports ----------
  app.get('/api/dashboard', (req, res) => {
    const today = localDate();
    const nowIso = new Date().toISOString();
    const since30 = new Date(Date.now() - 30 * 864e5).toISOString();
    const one = (sql, ...a) => db.prepare(sql).get(...a).n;
    res.json({
      counts: {
        admitted: one("SELECT COUNT(*) n FROM patients WHERE status = 'admitted'"),
        samples_pending: one("SELECT COUNT(*) n FROM samples WHERE status != 'reported'"),
        reports_today: one('SELECT COUNT(*) n FROM samples WHERE reported_at >= ?', new Date(`${today}T00:00:00`).toISOString()),
        mdro_30d: one("SELECT COUNT(*) n FROM samples WHERE mdro IS NOT NULL AND mdro != '' AND reported_at >= ?", since30),
        abx_active: one("SELECT COUNT(*) n FROM antibiotics WHERE status = 'active'"),
        abx_review_due: one("SELECT COUNT(*) n FROM antibiotics WHERE status = 'active' AND next_review_at <= ?", nowIso),
        followups_due: one("SELECT COUNT(*) n FROM followups WHERE status = 'pending' AND due_date <= ?", today),
        wound_concerns_30d: one("SELECT COUNT(*) n FROM photos WHERE wound_status IN ('discharge','dehiscence','ssi_suspected') AND taken_at >= ?", since30),
      },
      recent_reports: db.prepare(`
        SELECT s.id, s.sample_type, s.source_site, s.result, s.organism, s.mdro, s.reported_at, p.id AS patient_id, p.name AS patient_name, p.mrn
        FROM samples s JOIN patients p ON p.id = s.patient_id WHERE s.status = 'reported' ORDER BY s.reported_at DESC LIMIT 8`).all(),
      reviews_due: db.prepare(`
        SELECT a.id, a.drug, a.indication, a.start_at, a.next_review_at, p.id AS patient_id, p.name AS patient_name, p.mrn, p.ward
        FROM antibiotics a JOIN patients p ON p.id = a.patient_id
        WHERE a.status = 'active' AND a.next_review_at <= ? ORDER BY a.next_review_at LIMIT 20`).all(nowIso),
      followups_due: db.prepare(`
        SELECT f.id, f.title, f.due_date, p.id AS patient_id, p.name AS patient_name, p.mrn, p.ward
        FROM followups f JOIN patients p ON p.id = f.patient_id
        WHERE f.status = 'pending' AND f.due_date <= ? ORDER BY f.due_date LIMIT 20`).all(today),
    });
  });

  app.get('/api/reports/summary', allow('icn', 'doctor'), (req, res) => {
    const to = isDate(req.query.to) ? req.query.to : localDate();
    const from = isDate(req.query.from) ? req.query.from : addDays(to, -29);
    const fromIso = new Date(`${from}T00:00:00`).toISOString();
    const toIso_ = new Date(`${addDays(to, 1)}T00:00:00`).toISOString();

    // Days of therapy (DOT) per drug within the window
    const abx = db.prepare('SELECT * FROM antibiotics WHERE start_at < ? AND (stopped_at IS NULL OR stopped_at >= ?)').all(toIso_, fromIso);
    const dot = {};
    const byIndication = { prophylaxis: 0, empirical: 0, definitive: 0 };
    for (const a of abx) {
      const s = localDate(new Date(a.start_at)) < from ? from : localDate(new Date(a.start_at));
      const eRaw = a.stopped_at ? localDate(new Date(a.stopped_at)) : localDate();
      const e = eRaw > to ? to : eRaw;
      const days = Math.max(0, daysBetween(s, e) + 1);
      dot[a.drug] = (dot[a.drug] || 0) + days;
      byIndication[a.indication] += days;
    }
    const prophylaxisOver24 = abx.filter((a) => a.indication === 'prophylaxis').filter((a) => {
      const end = a.stopped_at ? new Date(a.stopped_at) : new Date();
      return end - new Date(a.start_at) > 24 * 3600e3;
    }).length;
    const prophylaxisTotal = abx.filter((a) => a.indication === 'prophylaxis').length;

    const organisms = db.prepare(`
      SELECT organism, COUNT(*) AS n, SUM(CASE WHEN mdro IS NOT NULL AND mdro != '' THEN 1 ELSE 0 END) AS mdro
      FROM samples WHERE status = 'reported' AND result IN ('growth','mixed') AND organism IS NOT NULL
        AND reported_at >= ? AND reported_at < ? GROUP BY organism ORDER BY n DESC`).all(fromIso, toIso_);
    const mdro = db.prepare(`SELECT mdro, COUNT(*) AS n FROM samples WHERE mdro IS NOT NULL AND mdro != ''
      AND reported_at >= ? AND reported_at < ? GROUP BY mdro ORDER BY n DESC`).all(fromIso, toIso_);
    const cultures = db.prepare(`SELECT result, COUNT(*) AS n FROM samples WHERE status = 'reported'
      AND reported_at >= ? AND reported_at < ? GROUP BY result`).all(fromIso, toIso_);
    const tat = db.prepare(`SELECT AVG((julianday(reported_at) - julianday(collected_at)) * 24) AS hours FROM samples
      WHERE status = 'reported' AND reported_at >= ? AND reported_at < ?`).get(fromIso, toIso_).hours;

    const surgeries = db.prepare('SELECT COUNT(*) AS n FROM patients WHERE surgery_date BETWEEN ? AND ?').get(from, to).n;
    const ssi = db.prepare(`SELECT COUNT(DISTINCT f.patient_id) AS n FROM followups f JOIN patients p ON p.id = f.patient_id
      WHERE f.ssi_detected = 1 AND p.surgery_date BETWEEN ? AND ?`).get(from, to).n;

    res.json({
      from, to,
      antibiotics: {
        dot: Object.entries(dot).map(([drug, days]) => ({ drug, days })).sort((a, b) => b.days - a.days),
        dot_by_indication: byIndication,
        courses: abx.length,
        prophylaxis_total: prophylaxisTotal,
        prophylaxis_over_24h: prophylaxisOver24,
      },
      cultures: { results: cultures, organisms, mdro, mean_turnaround_hours: tat == null ? null : Math.round(tat * 10) / 10 },
      ssi: { surgeries, ssi, rate_percent: surgeries ? Math.round((ssi / surgeries) * 1000) / 10 : null },
    });
  });

  const csvCell = (v) => {
    if (v == null) return '';
    let s = String(v);
    if (/^[=+\-@]/.test(s)) s = `'${s}`; // avoid spreadsheet formula injection
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  app.get('/api/export/:kind.csv', allow('icn', 'doctor'), (req, res) => {
    const queries = {
      samples: `SELECT p.mrn, p.name, p.ward, s.sample_type, s.source_site, s.location, s.collected_at, s.lab_no,
        s.received_at, s.reported_at, s.result, s.organism, s.colony_count, s.mdro, s.sensitivity, s.report_notes
        FROM samples s JOIN patients p ON p.id = s.patient_id ORDER BY s.collected_at`,
      antibiotics: `SELECT p.mrn, p.name, p.ward, a.drug, a.dose, a.route, a.frequency, a.indication, a.start_at,
        a.planned_days, a.status, a.stopped_at, a.stop_reason, a.prescribed_by
        FROM antibiotics a JOIN patients p ON p.id = a.patient_id ORDER BY a.start_at`,
      followups: `SELECT p.mrn, p.name, p.procedure_name, p.surgery_date, f.type, f.title, f.due_date, f.status,
        f.done_at, f.ssi_detected, f.outcome FROM followups f JOIN patients p ON p.id = f.patient_id
        WHERE f.status != 'cancelled' ORDER BY f.due_date`,
    };
    const sql = queries[req.params.kind];
    if (!sql) throw new HttpError(404, 'Unknown export');
    const rows = db.prepare(sql).all();
    const cols = rows.length ? Object.keys(rows[0]) : [];
    const csv = [cols.join(','), ...rows.map((r) => cols.map((c) => csvCell(r[c])).join(','))].join('\n');
    audit(req.user, 'export', req.params.kind, null);
    res.set('Content-Disposition', `attachment; filename="${req.params.kind}-${localDate()}.csv"`);
    res.type('text/csv').send(csv);
  });

  app.get('/api/audit', allow('admin'), (req, res) => {
    res.json(db.prepare(`SELECT a.*, u.name AS user_name FROM audit_log a LEFT JOIN users u ON u.id = a.user_id
      ORDER BY a.id DESC LIMIT 300`).all());
  });

  // ---------- static frontend ----------
  app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));
  app.use(express.static(path.join(__dirname, '..', 'public'), {
    setHeaders: (res, file) => { if (file.endsWith('sw.js')) res.set('Cache-Control', 'no-cache'); },
  }));

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (err instanceof multer.MulterError) return res.status(400).json({ error: err.message });
    if (err.status && err.status < 500) return res.status(err.status).json({ error: err.message });
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  });

  return app;
}

/** Loose match between a sensitivity panel name and a prescribed drug name. */
function drugMatches(a, b) {
  const norm = (s) => String(s).toLowerCase().replace(/[^a-z]/g, '');
  const x = norm(a); const y = norm(b);
  if (!x || !y) return false;
  return x === y || (x.length >= 5 && y.includes(x)) || (y.length >= 5 && x.includes(y));
}

module.exports = { createApp, drugMatches };
