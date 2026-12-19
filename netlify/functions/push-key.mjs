// Gives phones the public key they need to sign up for notifications.
import { adminClient, json, notConfigured, vapidKeys } from '../lib/server.mjs';

export default async () => {
  const db = adminClient();
  if (!db) return notConfigured();
  try {
    const { publicKey } = await vapidKeys(db);
    return json({ publicKey });
  } catch (err) {
    console.error(err);
    return json({ error: 'Could not read notification keys. Has supabase/setup.sql been run?' }, 500);
  }
};

export const config = { path: '/api/push-key' };
