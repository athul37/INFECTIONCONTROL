// Lets an admin add staff accounts directly and reset passwords
// (both need the Supabase secret key, so they cannot run in the browser).
import { adminClient, json, notConfigured, ROLES } from '../lib/server.mjs';

export default async (req) => {
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405);
  const db = adminClient();
  if (!db) return notConfigured();

  const token = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  const { data: auth } = await db.auth.getUser(token);
  if (!auth?.user) return json({ error: 'Please sign in again' }, 401);
  const { data: me } = await db.from('profiles').select('role, active').eq('id', auth.user.id).single();
  if (!me || me.role !== 'admin' || !me.active) return json({ error: 'Only admins can do this' }, 403);

  let b;
  try { b = await req.json(); } catch { return json({ error: 'bad request' }, 400); }
  const audit = (action, id) => db.from('audit_log').insert({ user_id: auth.user.id, action, entity: 'profiles', entity_id: id });

  if (b.action === 'create') {
    const email = String(b.email || '').trim().toLowerCase();
    const name = String(b.name || '').trim();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return json({ error: 'Enter a valid email address' }, 400);
    if (!name) return json({ error: 'Enter the name' }, 400);
    if (!ROLES.includes(b.role)) return json({ error: 'Choose a role' }, 400);
    if (String(b.password || '').length < 8) return json({ error: 'Password must be at least 8 characters' }, 400);
    const { data, error } = await db.auth.admin.createUser({
      email, password: String(b.password), email_confirm: true, user_metadata: { name },
    });
    if (error) return json({ error: /already/i.test(error.message) ? 'An account with this email already exists' : error.message }, 400);
    const { error: e2 } = await db.from('profiles').update({ role: b.role, name }).eq('id', data.user.id);
    if (e2) return json({ error: e2.message }, 500);
    await audit('create', data.user.id);
    return json({ id: data.user.id });
  }

  if (b.action === 'reset_password') {
    if (String(b.password || '').length < 8) return json({ error: 'Password must be at least 8 characters' }, 400);
    const { error } = await db.auth.admin.updateUserById(String(b.user_id), { password: String(b.password) });
    if (error) return json({ error: error.message }, 400);
    await audit('reset_password', String(b.user_id));
    return json({ ok: true });
  }

  return json({ error: 'Unknown action' }, 400);
};

export const config = { path: '/api/admin-users' };
