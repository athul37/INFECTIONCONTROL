// Called by the database (pg_net) for every new alert: sends it to the phones of
// the staff it is meant for. Protected by a shared secret stored in the database.
import { adminClient, json, notConfigured, vapidKeys, webpush } from '../lib/server.mjs';

export default async (req) => {
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405);
  const db = adminClient();
  if (!db) return notConfigured();

  const { data: secret } = await db.from('app_secrets').select('value').eq('key', 'push_secret').single();
  if (!secret || req.headers.get('x-push-secret') !== secret.value) return json({ error: 'forbidden' }, 403);

  let id;
  try { ({ id } = await req.json()); } catch { return json({ error: 'bad request' }, 400); }

  // Claim the alert so it is only ever pushed once.
  const { data: n, error } = await db.from('notifications')
    .update({ pushed_at: new Date().toISOString() }).eq('id', id).is('pushed_at', null)
    .select().maybeSingle();
  if (error) return json({ error: error.message }, 500);
  if (!n) return json({ skipped: true });

  const { data: subs, error: subErr } = await db.from('push_subscriptions')
    .select('id, endpoint, keys, profiles!inner(role, active)');
  if (subErr) return json({ error: subErr.message }, 500);
  const targets = subs.filter(({ profiles: p }) => p.active && p.role !== 'pending'
    && (!n.target_roles || p.role === 'admin' || n.target_roles.includes(p.role)));
  if (!targets.length) return json({ sent: 0 });

  const keys = await vapidKeys(db);
  const subject = process.env.VAPID_SUBJECT || process.env.URL || new URL(req.url).origin;
  webpush.setVapidDetails(subject.startsWith('http') || subject.startsWith('mailto:') ? subject : `mailto:${subject}`,
    keys.publicKey, keys.privateKey);

  const payload = JSON.stringify({ id: n.id, title: n.title, body: n.body || '', link: n.link || '#/', priority: n.priority });
  const results = await Promise.allSettled(targets.map((s) => webpush.sendNotification(
    { endpoint: s.endpoint, keys: s.keys }, payload,
    { TTL: 24 * 3600, urgency: n.priority === 'high' ? 'high' : 'normal' })));

  const gone = targets.filter((s, i) => results[i].status === 'rejected' && [404, 410].includes(results[i].reason?.statusCode));
  if (gone.length) await db.from('push_subscriptions').delete().in('id', gone.map((s) => s.id));
  const failed = results.filter((r) => r.status === 'rejected').length - gone.length;
  if (failed) console.warn(`push: ${failed} delivery failure(s)`);
  return json({ sent: results.length - failed - gone.length, removed: gone.length, failed });
};

export const config = { path: '/api/push' };
