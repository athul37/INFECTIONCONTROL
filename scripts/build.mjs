// Netlify build: copies the app to dist/, adds the Supabase library and writes
// the project address + public key (from Netlify environment variables) into config.js.
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const out = path.join(root, 'dist');
const url = (process.env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
const key = (process.env.SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_ANON_KEY || '').trim();

function fail(msg) {
  console.error(`\n✖ ${msg}\n  See SETUP.md, step 4.\n`);
  process.exit(1);
}
if (!url || !key) {
  fail('SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY are not set. In Netlify: Site configuration → Environment variables → add both, then redeploy.');
}
let origin;
try { origin = new URL(url).origin; } catch { fail(`SUPABASE_URL is not a web address: "${url}"`); }
if (/(^|\.)supabase\.com$/.test(new URL(url).hostname)) {
  fail('SUPABASE_URL is the Supabase dashboard address. Use the Project URL instead: it looks like https://abcdefghijkl.supabase.co');
}
// The Project URL is just the address. People often copy the "RESTful endpoint"
// (…supabase.co/rest/v1/) instead, which breaks sign-in, so keep only the address.
if (new URL(url).pathname !== '/') console.warn(`ℹ SUPABASE_URL had extra text after the address; using ${origin}`);
const jwtRole = (() => {
  try { return JSON.parse(Buffer.from(key.split('.')[1], 'base64url').toString()).role; } catch { return null; }
})();
if (key.startsWith('sb_secret_') || jwtRole === 'service_role') {
  fail('SUPABASE_PUBLISHABLE_KEY looks like a SECRET key. Use the publishable (or anon) key here – never the secret one.');
}

fs.rmSync(out, { recursive: true, force: true });
fs.cpSync(path.join(root, 'public'), out, { recursive: true });
fs.mkdirSync(path.join(out, 'vendor'), { recursive: true });
fs.copyFileSync(path.join(root, 'node_modules/@supabase/supabase-js/dist/umd/supabase.js'), path.join(out, 'vendor/supabase.js'));
fs.copyFileSync(path.join(root, 'node_modules/fflate/umd/index.js'), path.join(out, 'vendor/fflate.js'));
fs.writeFileSync(path.join(out, 'config.js'), `window.IC_CONFIG = ${JSON.stringify({ url: origin, key })};\n`);

const ws = origin.replace(/^http/, 'ws');
const csp = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  `img-src 'self' blob: data: ${origin}`,
  `connect-src 'self' ${origin} ${ws}`,
  "worker-src 'self'",
  "manifest-src 'self'",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join('; ');
fs.writeFileSync(path.join(out, '_headers'), `/*
  Content-Security-Policy: ${csp}
  X-Content-Type-Options: nosniff
  X-Frame-Options: DENY
  Referrer-Policy: no-referrer
  Permissions-Policy: geolocation=(), microphone=()

/sw.js
  Cache-Control: no-cache

/config.js
  Cache-Control: no-cache
`);
console.log(`✔ Built dist/ for ${origin}`);
