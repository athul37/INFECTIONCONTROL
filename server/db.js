'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const SCHEMA = `
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin','icn','doctor','nurse','lab')),
  password_hash TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  expires_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS patients (
  id INTEGER PRIMARY KEY,
  mrn TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  age INTEGER,
  sex TEXT,
  ward TEXT,
  bed TEXT,
  consultant TEXT,
  diagnosis TEXT,
  procedure_name TEXT,
  surgery_date TEXT,
  implant INTEGER NOT NULL DEFAULT 0,
  wound_class TEXT,
  admitted_at TEXT,
  discharged_at TEXT,
  status TEXT NOT NULL DEFAULT 'admitted' CHECK (status IN ('admitted','discharged','deceased')),
  isolation TEXT,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS samples (
  id INTEGER PRIMARY KEY,
  patient_id INTEGER NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  sample_type TEXT NOT NULL,
  source_site TEXT NOT NULL,
  location TEXT,
  collected_at TEXT NOT NULL,
  collected_by INTEGER REFERENCES users(id),
  notes TEXT,
  status TEXT NOT NULL DEFAULT 'collected' CHECK (status IN ('collected','in_lab','reported')),
  lab_no TEXT,
  received_at TEXT,
  received_by INTEGER REFERENCES users(id),
  reported_at TEXT,
  reported_by INTEGER REFERENCES users(id),
  result TEXT CHECK (result IN ('no_growth','growth','contaminant','mixed')),
  organism TEXT,
  colony_count TEXT,
  mdro TEXT,
  sensitivity TEXT,
  report_notes TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS photos (
  id INTEGER PRIMARY KEY,
  patient_id INTEGER NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  category TEXT NOT NULL CHECK (category IN ('pre_op','intra_op','wound')),
  taken_at TEXT NOT NULL,
  file TEXT NOT NULL,
  mime TEXT NOT NULL,
  notes TEXT,
  wound_status TEXT CHECK (wound_status IN ('healthy','erythema','discharge','dehiscence','ssi_suspected')),
  uploaded_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS antibiotics (
  id INTEGER PRIMARY KEY,
  patient_id INTEGER NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  drug TEXT NOT NULL,
  dose TEXT,
  route TEXT,
  frequency TEXT,
  indication TEXT NOT NULL CHECK (indication IN ('prophylaxis','empirical','definitive')),
  start_at TEXT NOT NULL,
  planned_days INTEGER,
  next_review_at TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','stopped')),
  stopped_at TEXT,
  stop_reason TEXT,
  sample_id INTEGER REFERENCES samples(id) ON DELETE SET NULL,
  prescribed_by TEXT,
  notes TEXT,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS antibiotic_reviews (
  id INTEGER PRIMARY KEY,
  antibiotic_id INTEGER NOT NULL REFERENCES antibiotics(id) ON DELETE CASCADE,
  reviewed_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  reviewed_by INTEGER REFERENCES users(id),
  decision TEXT NOT NULL CHECK (decision IN ('continue','de_escalate','escalate','iv_to_oral','stop')),
  notes TEXT
);

CREATE TABLE IF NOT EXISTS followups (
  id INTEGER PRIMARY KEY,
  patient_id INTEGER NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  type TEXT NOT NULL CHECK (type IN ('wound_check','ssi_surveillance','antibiotic_review','culture_review','other')),
  title TEXT NOT NULL,
  due_date TEXT NOT NULL,
  notes TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','done','cancelled')),
  outcome TEXT,
  ssi_detected INTEGER,
  auto INTEGER NOT NULL DEFAULT 0,
  done_at TEXT,
  done_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS notifications (
  id INTEGER PRIMARY KEY,
  type TEXT NOT NULL,
  priority TEXT NOT NULL DEFAULT 'normal' CHECK (priority IN ('normal','high')),
  title TEXT NOT NULL,
  body TEXT,
  patient_id INTEGER REFERENCES patients(id) ON DELETE CASCADE,
  link TEXT,
  target_roles TEXT,
  dedupe_key TEXT UNIQUE,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS notification_reads (
  notification_id INTEGER NOT NULL REFERENCES notifications(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  read_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (notification_id, user_id)
);

CREATE TABLE IF NOT EXISTS push_subscriptions (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  endpoint TEXT NOT NULL UNIQUE,
  keys TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  entity TEXT NOT NULL,
  entity_id INTEGER,
  detail TEXT,
  at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE INDEX IF NOT EXISTS idx_samples_patient ON samples(patient_id);
CREATE INDEX IF NOT EXISTS idx_samples_status ON samples(status);
CREATE INDEX IF NOT EXISTS idx_photos_patient ON photos(patient_id);
CREATE INDEX IF NOT EXISTS idx_abx_patient ON antibiotics(patient_id);
CREATE INDEX IF NOT EXISTS idx_abx_status ON antibiotics(status);
CREATE INDEX IF NOT EXISTS idx_followups_due ON followups(status, due_date);
CREATE INDEX IF NOT EXISTS idx_notifications_created ON notifications(created_at);
`;

function openDb(dataDir) {
  fs.mkdirSync(dataDir, { recursive: true });
  const db = new DatabaseSync(path.join(dataDir, 'infection-control.db'));
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec(SCHEMA);
  return db;
}

/** Run fn inside a transaction. */
function tx(db, fn) {
  db.exec('BEGIN');
  try {
    const out = fn();
    db.exec('COMMIT');
    return out;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

module.exports = { openDb, tx };
