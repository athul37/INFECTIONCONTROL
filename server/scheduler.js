'use strict';
const { localDate, daysBetween } = require('./util');

/**
 * Periodic checks that raise reminders. Each reminder has a dedupe key, so
 * running the check repeatedly never notifies twice for the same event.
 */
function runChecks(db, notifier, now = new Date()) {
  const nowIso = now.toISOString();
  const today = localDate(now);
  let sent = 0;
  const send = (n) => { if (notifier.send(n)) sent++; };

  // 1. Antibiotic reviews due (antibiotic time-out)
  for (const a of db.prepare(`
      SELECT a.*, p.name, p.mrn, p.ward FROM antibiotics a JOIN patients p ON p.id = a.patient_id
      WHERE a.status = 'active' AND a.next_review_at IS NOT NULL AND a.next_review_at <= ?`).all(nowIso)) {
    send({
      type: 'antibiotic_review', priority: 'high',
      title: `Antibiotic review due: ${a.drug}`,
      body: `${a.name} (${a.mrn}), ${a.ward || 'ward n/a'}: ${a.indication} ${a.drug} started ${localDate(new Date(a.start_at))}. Review: continue, de-escalate, IV→oral or stop?`,
      patientId: a.patient_id, link: `#/patients/${a.patient_id}/antibiotics`,
      roles: ['doctor', 'icn'], dedupeKey: `abx-review:${a.id}:${a.next_review_at}`,
    });
  }

  // 2. Planned course complete
  for (const a of db.prepare(`
      SELECT a.*, p.name, p.mrn FROM antibiotics a JOIN patients p ON p.id = a.patient_id
      WHERE a.status = 'active' AND a.planned_days IS NOT NULL`).all()) {
    const day = daysBetween(localDate(new Date(a.start_at)), today) + 1;
    if (day > a.planned_days) {
      send({
        type: 'antibiotic_course', priority: 'high',
        title: `Course complete: ${a.drug}`,
        body: `${a.name} (${a.mrn}) is on day ${day} of a planned ${a.planned_days}-day course. Stop or document reason to continue.`,
        patientId: a.patient_id, link: `#/patients/${a.patient_id}/antibiotics`,
        roles: ['doctor', 'icn'], dedupeKey: `abx-course:${a.id}`,
      });
    }
  }

  // 3. Surgical prophylaxis running beyond 24 hours
  const dayAgo = new Date(now.getTime() - 24 * 3600e3).toISOString();
  for (const a of db.prepare(`
      SELECT a.*, p.name, p.mrn FROM antibiotics a JOIN patients p ON p.id = a.patient_id
      WHERE a.status = 'active' AND a.indication = 'prophylaxis' AND a.start_at <= ?`).all(dayAgo)) {
    send({
      type: 'prophylaxis_24h', priority: 'high',
      title: `Prophylaxis > 24 h: ${a.drug}`,
      body: `${a.name} (${a.mrn}) has had surgical prophylaxis for more than 24 hours. Consider stopping.`,
      patientId: a.patient_id, link: `#/patients/${a.patient_id}/antibiotics`,
      roles: ['doctor', 'icn'], dedupeKey: `abx-proph24:${a.id}`,
    });
  }

  // 4. Follow-ups due today, and overdue ones (once)
  for (const f of db.prepare(`
      SELECT f.*, p.name, p.mrn, p.ward FROM followups f JOIN patients p ON p.id = f.patient_id
      WHERE f.status = 'pending' AND f.due_date <= ?`).all(today)) {
    const overdue = f.due_date < today;
    send({
      type: 'followup', priority: overdue ? 'high' : 'normal',
      title: overdue ? `Overdue follow-up: ${f.title}` : `Follow-up due today: ${f.title}`,
      body: `${f.name} (${f.mrn})${f.ward ? ', ' + f.ward : ''}. Due ${f.due_date}.`,
      patientId: f.patient_id, link: `#/patients/${f.patient_id}/followups`,
      dedupeKey: `followup:${f.id}:${overdue ? 'overdue' : 'due'}`,
    });
  }

  // 5. Samples collected but not received by the lab within 4 hours
  const fourHoursAgo = new Date(now.getTime() - 4 * 3600e3).toISOString();
  for (const s of db.prepare(`
      SELECT s.*, p.name, p.mrn FROM samples s JOIN patients p ON p.id = s.patient_id
      WHERE s.status = 'collected' AND s.collected_at <= ?`).all(fourHoursAgo)) {
    send({
      type: 'sample_delay', priority: 'high',
      title: `Sample not received by lab: ${s.sample_type}`,
      body: `${s.sample_type} from ${s.source_site} (${s.name}, ${s.mrn}) collected ${new Date(s.collected_at).toLocaleString()} is not yet marked received.`,
      patientId: s.patient_id, link: `#/samples`, roles: ['lab', 'nurse', 'icn'],
      dedupeKey: `sample-delay:${s.id}`,
    });
  }

  return sent;
}

function startScheduler(db, notifier, intervalMs = 60_000) {
  const tick = () => {
    try { runChecks(db, notifier); } catch (err) { console.error('scheduler error', err); }
  };
  tick();
  const t = setInterval(tick, intervalMs);
  t.unref();
  return () => clearInterval(t);
}

module.exports = { runChecks, startScheduler };
