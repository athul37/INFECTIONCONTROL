// Local preview without Netlify: serves dist/ and runs netlify/functions/* under /api/*.
// Usage: npm run build && node scripts/dev.mjs   (PORT defaults to 8888)
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const dist = path.join(root, 'dist');
const fnDir = path.join(root, 'netlify/functions');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.json': 'application/json' };

// Apply the same security headers Netlify serves (from dist/_headers, "/*" block)
const siteHeaders = {};
try {
  const block = fs.readFileSync(path.join(dist, '_headers'), 'utf8').split(/\n\s*\n/)[0].split('\n').slice(1);
  for (const line of block) { const i = line.indexOf(':'); if (i > 0) siteHeaders[line.slice(0, i).trim()] = line.slice(i + 1).trim(); }
} catch { /* not built yet */ }

const routes = {};
for (const f of fs.readdirSync(fnDir).filter((x) => x.endsWith('.mjs'))) {
  const mod = await import(path.join(fnDir, f));
  routes[mod.config?.path || `/.netlify/functions/${f.slice(0, -4)}`] = mod.default;
}

http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const fn = routes[url.pathname];
  if (fn) {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const request = new Request(url, { method: req.method, headers: req.headers, body: chunks.length ? Buffer.concat(chunks) : undefined });
    try {
      const out = await fn(request, {});
      res.writeHead(out.status, Object.fromEntries(out.headers));
      res.end(Buffer.from(await out.arrayBuffer()));
    } catch (err) {
      console.error(err);
      res.writeHead(500).end('function error');
    }
    return;
  }
  let file = path.join(dist, path.normalize(decodeURIComponent(url.pathname)).replace(/^(\.\.[/\\])+/, ''));
  if (file.endsWith(path.sep) || !path.extname(file)) file = path.join(dist, 'index.html');
  if (!file.startsWith(dist) || !fs.existsSync(file)) return res.writeHead(404).end('not found');
  res.writeHead(200, { ...siteHeaders, 'content-type': TYPES[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-cache' });
  fs.createReadStream(file).pipe(res);
}).listen(Number(process.env.PORT) || 8888, () => console.log(`Preview on http://localhost:${process.env.PORT || 8888}`));
