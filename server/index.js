'use strict';
const path = require('node:path');
const { openDb } = require('./db');
const { ensureAdmin } = require('./auth');
const { Notifier } = require('./notify');
const { startScheduler } = require('./scheduler');
const { createApp } = require('./app');

const PORT = Number(process.env.PORT) || 3000;
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(__dirname, '..', 'data'));

const db = openDb(DATA_DIR);
const createdPw = ensureAdmin(db, process.env.ADMIN_PASSWORD);
if (createdPw) {
  console.log('\n  First run: created user "admin"');
  console.log(`  Password: ${process.env.ADMIN_PASSWORD ? '(from ADMIN_PASSWORD)' : createdPw}`);
  console.log('  Sign in and change it, then add staff under Admin → Users.\n');
}

const notifier = new Notifier(db, { vapidSubject: process.env.VAPID_SUBJECT });
const app = createApp({ db, notifier, dataDir: DATA_DIR, secureCookies: process.env.SECURE_COOKIES === '1' });
startScheduler(db, notifier);
setInterval(() => notifier.heartbeat(), 25_000).unref();

app.listen(PORT, () => {
  console.log(`Infection Control running on http://localhost:${PORT}  (data: ${DATA_DIR})`);
});
