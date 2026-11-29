// A tiny stand-in for the parts of Supabase that scripts/backup.sh and scripts/restore.sh call.
// FOR scripts/backup-selftest.sh ONLY: it follows the storage-js request shapes, it is not Supabase.
//   node mock-supabase.mjs <port> <bucket folder> <service key>
// REST keep-alive: GET /rest/v1/payers; storage: list, download, upload. Wrong key -> 401.
import { createServer } from 'node:http';
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';

const [port, root, key] = [Number(process.argv[2]), resolve(process.argv[3]), process.argv[4]];
const reply = (res, code, body, type = 'application/json') => {
  res.writeHead(code, { 'content-type': type });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
};
const safe = (rel) => {
  const p = resolve(join(root, rel));
  return p === root || p.startsWith(root + sep) ? p : null;
};

createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  // like the real gateway: the key must be on `apikey`; an Authorization header, if present, must carry the same key
  const auth = req.headers.authorization;
  if (req.headers.apikey !== key || (auth !== undefined && auth !== `Bearer ${key}`)) return reply(res, 401, { message: 'bad key' });
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    const body = Buffer.concat(chunks);
    if (req.method === 'GET' && url.pathname === '/rest/v1/payers') return reply(res, 200, []);
    const list = url.pathname.match(/^\/storage\/v1\/object\/list\/([^/]+)$/);
    if (req.method === 'POST' && list) {
      const { prefix = '', limit = 100, offset = 0 } = JSON.parse(body.toString());
      const dir = safe(prefix);
      if (!dir || !existsSync(dir)) return reply(res, 200, []);
      const items = readdirSync(dir).sort().map((name) => {
        const st = statSync(join(dir, name));
        return st.isDirectory()
          ? { name, id: null, updated_at: null, created_at: null, last_accessed_at: null, metadata: null }
          : { name, id: `id-${name}`, updated_at: '2026-01-01T00:00:00Z', metadata: { size: st.size, mimetype: 'application/octet-stream' } };
      });
      return reply(res, 200, items.slice(offset, offset + limit));
    }
    const obj = url.pathname.match(/^\/storage\/v1\/object\/([^/]+)\/(.+)$/);
    if (obj && obj[1] !== 'list') {
      const file = safe(decodeURIComponent(obj[2]));
      if (!file) return reply(res, 400, { message: 'bad path' });
      if (req.method === 'GET') {
        return existsSync(file) && statSync(file).isFile() ? reply(res, 200, readFileSync(file), 'application/octet-stream') : reply(res, 404, { message: 'not found' });
      }
      if (req.method === 'POST') {
        if (existsSync(file)) return reply(res, 409, { message: 'exists' });
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, body);
        return reply(res, 200, { Key: obj[2] });
      }
    }
    reply(res, 404, { message: 'no such route' });
  });
}).listen(port, '127.0.0.1', () => console.log('mock listening'));
