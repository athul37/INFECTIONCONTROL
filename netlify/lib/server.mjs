// Shared code for the Netlify functions (phone notifications and staff accounts).
import { createClient } from '@supabase/supabase-js';
import webpush from 'web-push';

export const ROLES = ['admin', 'icn', 'doctor', 'nurse', 'lab'];

export const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
});

/** Supabase client with the secret key, or null if Netlify has not been given it. */
export function adminClient() {
  const url = (process.env.SUPABASE_URL || '').trim();
  const key = (process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!url || !key) return null;
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

export const notConfigured = () => json({
  error: 'Not set up yet: add SUPABASE_SECRET_KEY in Netlify (see SETUP.md, step 6).',
}, 501);

/** VAPID keys for Web Push, created once and kept in the database (app_secrets). */
export async function vapidKeys(db) {
  const read = async () => {
    const { data, error } = await db.from('app_secrets').select('key, value').in('key', ['vapid_public', 'vapid_private']);
    if (error) throw error;
    return Object.fromEntries(data.map((r) => [r.key, r.value]));
  };
  let v = await read();
  if (!v.vapid_public || !v.vapid_private) {
    const k = webpush.generateVAPIDKeys();
    const { error } = await db.from('app_secrets').upsert(
      [{ key: 'vapid_public', value: k.publicKey }, { key: 'vapid_private', value: k.privateKey }],
      { onConflict: 'key', ignoreDuplicates: true });
    if (error) throw error;
    v = await read();
  }
  return { publicKey: v.vapid_public, privateKey: v.vapid_private };
}

export { webpush };
