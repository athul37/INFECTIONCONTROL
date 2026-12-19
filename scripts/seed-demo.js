'use strict';
// Fills an EMPTY database with fictional demo data so staff can try the app.
// Usage: npm run seed:demo   (uses DATA_DIR, default ./data)
const path = require('node:path');
const { openDb, tx } = require('../server/db');
const { hashPassword } = require('../server/auth');
const { localDate, addDays } = require('../server/util');

const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(__dirname, '..', 'data'));
const db = openDb(DATA_DIR);

if (db.prepare('SELECT COUNT(*) n FROM patients').get().n > 0) {
  console.error('Database already has patients – demo data not added.');
  process.exit(1);
}

const today = localDate();
const hoursAgo = (h) => new Date(Date.now() - h * 3600e3).toISOString();
const DEMO_PW = 'demo-pass-1';

tx(db, () => {
  const users = {};
  for (const [username, name, role] of [
    ['admin', 'Administrator', 'admin'], ['icn', 'Sr. Mary (ICN)', 'icn'], ['drrao', 'Dr. Rao', 'doctor'],
    ['nurse', 'Anita (Staff Nurse)', 'nurse'], ['lab', 'Microbiology Lab', 'lab'],
  ]) {
    const existing = db.prepare('SELECT id FROM users WHERE username = ?').get(username);
    users[username] = existing ? existing.id : Number(db.prepare('INSERT INTO users (username, name, role, password_hash) VALUES (?,?,?,?)')
      .run(username, name, role, hashPassword(DEMO_PW)).lastInsertRowid);
  }

  const pat = db.prepare(`INSERT INTO patients (mrn, name, age, sex, ward, bed, consultant, diagnosis, procedure_name, surgery_date,
    implant, wound_class, admitted_at, status, isolation, created_by) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  const fu = db.prepare('INSERT INTO followups (patient_id, type, title, due_date, auto, status, done_at, outcome, ssi_detected) VALUES (?,?,?,?,1,?,?,?,?)');
  const addPatient = (p) => {
    const id = Number(pat.run(p.mrn, p.name, p.age, p.sex, p.ward, p.bed, p.consultant, p.diagnosis, p.proc ?? null, p.surgery ?? null,
      p.implant ? 1 : 0, p.wc ?? null, addDays(p.surgery || today, -1), 'admitted', p.isolation || null, users.nurse).lastInsertRowid);
    if (p.surgery) {
      const plan = [[3, 'wound_check', 'Wound check – POD 3'], [7, 'wound_check', 'Wound check – POD 7'],
        [14, 'wound_check', 'Wound check / suture removal – POD 14'], [30, 'ssi_surveillance', 'SSI surveillance – 30 days']];
      if (p.implant) plan.push([90, 'ssi_surveillance', 'SSI surveillance – 90 days (implant)']);
      for (const [d, type, title] of plan) {
        const due = addDays(p.surgery, d);
        const done = due < addDays(today, -1);
        fu.run(id, type, title, due, done ? 'done' : 'pending', done ? new Date(due + 'T10:00:00').toISOString() : null,
          done ? 'Wound clean and dry' : null, done ? 0 : null);
      }
    }
    return id;
  };

  const p1 = addPatient({ mrn: 'IP24-1187', name: 'Ramesh Kumar', age: 64, sex: 'M', ward: 'Ortho ward', bed: '12', consultant: 'Dr. Rao',
    diagnosis: 'OA knee', proc: 'Total knee replacement (L)', surgery: addDays(today, -6), implant: true, wc: 'clean', isolation: 'Contact precautions (MRSA)' });
  const p2 = addPatient({ mrn: 'IP24-1203', name: 'Lakshmi Devi', age: 52, sex: 'F', ward: 'Surgical ICU', bed: '3', consultant: 'Dr. Menon',
    diagnosis: 'Perforated appendix', proc: 'Emergency laparotomy', surgery: addDays(today, -3), wc: 'dirty' });
  const p3 = addPatient({ mrn: 'IP24-1210', name: 'Joseph Mathew', age: 71, sex: 'M', ward: 'Medical ward', bed: '21', consultant: 'Dr. Iyer',
    diagnosis: 'Urosepsis' });
  addPatient({ mrn: 'IP24-1215', name: 'Fatima Begum', age: 38, sex: 'F', ward: 'Obstetrics', bed: '7', consultant: 'Dr. Thomas',
    diagnosis: 'Term pregnancy', proc: 'LSCS', surgery: today, wc: 'clean_contaminated' });

  const smp = db.prepare(`INSERT INTO samples (patient_id, sample_type, source_site, location, collected_at, collected_by, status, lab_no,
    received_at, reported_at, reported_by, result, organism, colony_count, mdro, sensitivity, report_notes) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  const sens = (o) => JSON.stringify(Object.entries(o).map(([antibiotic, result]) => ({ antibiotic, result })));
  smp.run(p1, 'Pus swab', 'Left knee wound', 'Ortho ward', hoursAgo(50), users.nurse, 'reported', 'M-5521', hoursAgo(48), hoursAgo(4), users.lab,
    'growth', 'Staphylococcus aureus', 'Heavy', 'MRSA',
    sens({ Oxacillin: 'R', Cefoxitin: 'R', Clindamycin: 'S', 'Co-trimoxazole': 'S', Vancomycin: 'S', Linezolid: 'S', Cefazolin: 'R' }), 'MRSA isolated. Inform infection control.');
  smp.run(p2, 'Pus swab', 'Peritoneal fluid (intra-op)', 'OT 2', hoursAgo(74), users.nurse, 'reported', 'M-5530', hoursAgo(72), hoursAgo(20), users.lab,
    'growth', 'Escherichia coli', 'Moderate', 'ESBL',
    sens({ Ceftriaxone: 'R', 'Piperacillin-tazobactam': 'S', Meropenem: 'S', Amikacin: 'S', Ciprofloxacin: 'R' }), null);
  smp.run(p3, 'Urine', 'Catheter urine', 'Medical ward', hoursAgo(30), users.nurse, 'in_lab', 'M-5560', hoursAgo(28), null, null, null, null, null, null, null, null);
  smp.run(p3, 'Blood culture', 'Peripheral – right arm (2 sets)', 'Medical ward', hoursAgo(2), users.nurse, 'collected', null, null, null, null, null, null, null, null, null, null);

  const abx = db.prepare(`INSERT INTO antibiotics (patient_id, drug, dose, route, frequency, indication, start_at, planned_days, next_review_at,
    status, stopped_at, stop_reason, prescribed_by, created_by) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  abx.run(p1, 'Cefazolin', '2 g', 'IV', 'q8h', 'prophylaxis', hoursAgo(6 * 24 + 2), 1, null, 'stopped', hoursAgo(6 * 24 - 20), 'Course complete', 'Dr. Rao', users.drrao);
  abx.run(p1, 'Vancomycin', '1 g', 'IV', 'q12h', 'definitive', hoursAgo(3), 14, new Date(Date.now() + 69 * 3600e3).toISOString(), 'active', null, null, 'Dr. Rao', users.drrao);
  abx.run(p2, 'Ceftriaxone', '2 g', 'IV', 'OD', 'empirical', hoursAgo(74), 7, hoursAgo(26), 'active', null, null, 'Dr. Menon', users.drrao);
  abx.run(p2, 'Metronidazole', '500 mg', 'IV', 'q8h', 'empirical', hoursAgo(74), 7, hoursAgo(26), 'active', null, null, 'Dr. Menon', users.drrao);
  abx.run(p3, 'Piperacillin-tazobactam', '4.5 g', 'IV', 'q6h', 'empirical', hoursAgo(30), 7, new Date(Date.now() + 18 * 3600e3).toISOString(), 'active', null, null, 'Dr. Iyer', users.drrao);

  const n = db.prepare('INSERT INTO notifications (type, priority, title, body, patient_id, link, created_at) VALUES (?,?,?,?,?,?,?)');
  n.run('culture_ready', 'high', 'Culture report ready: Pus swab – Left knee wound', 'Ramesh Kumar (IP24-1187) · Ortho ward · Growth: Staphylococcus aureus (Heavy)', p1, `#/patients/${p1}/samples`, hoursAgo(4));
  n.run('mdro_alert', 'high', 'MDRO alert: MRSA – Ramesh Kumar', 'Staphylococcus aureus (MRSA) in Pus swab from Left knee wound. Ortho ward bed 12. Start contact precautions / isolation.', p1, `#/patients/${p1}/samples`, hoursAgo(4));
  n.run('sample_collected', 'normal', 'Sample collected: Blood culture – Peripheral – right arm (2 sets)', 'Joseph Mathew (IP24-1210) · Medical ward', p3, `#/patients/${p3}/samples`, hoursAgo(2));
});

console.log(`Demo data added. Demo logins (password "${DEMO_PW}"): icn, drrao, nurse, lab` +
  ' – and "admin" if it did not exist yet. Delete the data folder before real use.');
