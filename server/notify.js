'use strict';
const webpush = require('web-push');

/**
 * Creates notifications, stores them, and delivers them instantly:
 *  - to every open app window via Server-Sent Events
 *  - to phones/desktops with the app closed via Web Push
 */
class Notifier {
  constructor(db, { vapidSubject = 'mailto:infection-control@localhost', log = console } = {}) {
    this.db = db;
    this.log = log;
    this.clients = new Set(); // { res, user }
    this.vapid = this.#loadVapid(vapidSubject);
  }

  #loadVapid(subject) {
    const get = (k) => this.db.prepare('SELECT value FROM settings WHERE key = ?').get(k)?.value;
    let publicKey = get('vapid_public');
    let privateKey = get('vapid_private');
    if (!publicKey || !privateKey) {
      ({ publicKey, privateKey } = webpush.generateVAPIDKeys());
      const put = this.db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)');
      put.run('vapid_public', publicKey);
      put.run('vapid_private', privateKey);
    }
    webpush.setVapidDetails(subject, publicKey, privateKey);
    return { publicKey };
  }

  addClient(res, user) {
    const client = { res, user };
    this.clients.add(client);
    return () => this.clients.delete(client);
  }

  static #targets(roles, user) {
    if (!roles) return true;
    return roles.split(',').includes(user.role) || user.role === 'admin';
  }

  /**
   * @param {object} n  { type, title, body, patientId, link, priority, roles: string[], dedupeKey }
   * @returns the stored notification, or null if dedupeKey was already used.
   */
  send(n) {
    const roles = n.roles && n.roles.length ? n.roles.join(',') : null;
    let info;
    try {
      info = this.db.prepare(`
        INSERT INTO notifications (type, priority, title, body, patient_id, link, target_roles, dedupe_key)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(
        n.type, n.priority || 'normal', n.title, n.body || null, n.patientId || null,
        n.link || null, roles, n.dedupeKey || null);
    } catch (err) {
      if (n.dedupeKey && /UNIQUE/.test(err.message)) return null;
      throw err;
    }
    const row = this.db.prepare('SELECT * FROM notifications WHERE id = ?').get(info.lastInsertRowid);
    const payload = { ...row, read: false };

    for (const c of this.clients) {
      if (!Notifier.#targets(roles, c.user)) continue;
      c.res.write(`event: notification\ndata: ${JSON.stringify(payload)}\n\n`);
    }
    this.#push(row, roles).catch((err) => this.log.error('push failed', err));
    return row;
  }

  async #push(row, roles) {
    const subs = this.db.prepare(`
      SELECT p.id, p.endpoint, p.keys, u.role FROM push_subscriptions p
      JOIN users u ON u.id = p.user_id WHERE u.active = 1`).all();
    const body = JSON.stringify({
      title: row.title, body: row.body || '', link: row.link || '/', id: row.id, priority: row.priority,
    });
    await Promise.all(subs.filter((s) => Notifier.#targets(roles, s)).map(async (s) => {
      try {
        await webpush.sendNotification({ endpoint: s.endpoint, keys: JSON.parse(s.keys) }, body,
          { TTL: 24 * 3600, urgency: row.priority === 'high' ? 'high' : 'normal' });
      } catch (err) {
        if (err.statusCode === 404 || err.statusCode === 410) {
          this.db.prepare('DELETE FROM push_subscriptions WHERE id = ?').run(s.id);
        } else {
          this.log.warn(`push to subscription ${s.id} failed: ${err.statusCode || err.message}`);
        }
      }
    }));
  }

  heartbeat() {
    for (const c of this.clients) c.res.write(': ping\n\n');
  }
}

module.exports = { Notifier };
