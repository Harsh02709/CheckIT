import { lstat, readdir, readFile } from 'node:fs/promises';
import { constants } from 'node:fs';
import { extname, join } from 'node:path';

const types = new Map(Object.entries({
  '.html': 'text/html; charset=utf-8', '.htm': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.txt': 'text/plain',
  '.png': 'image/png', '.gif': 'image/gif', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.webp': 'image/webp', '.avif': 'image/avif', '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.otf': 'font/otf',
}));

const headers = {
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
  'cross-origin-resource-policy': 'same-origin',
  'content-security-policy': [
    "default-src 'self'", "script-src 'self' 'unsafe-inline'", "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:", "font-src 'self' data:", "base-uri 'self'", "form-action 'self'",
    "frame-src 'none'", "frame-ancestors 'none'", "object-src 'none'", "worker-src 'none'",
  ].join('; '),
};

// Snapshot only the supported assets from a read-only mount. Requests look up
// exact keys in memory and never select a filesystem path or a Node module.
export async function staticSite(root) {
  const assets = new Map();
  let entries = 0;
  let remaining = 16 * 1024 * 1024;
  async function walk(directory, prefix, depth) {
    if (depth > 16) throw new Error('Static site exceeds 16 path components');
    for (const name of await readdir(directory)) {
      if (++entries > 1024) throw new Error('Static site exceeds 1024 entries');
      const path = join(directory, name);
      const info = await lstat(path);
      if (!info.isFile() && !info.isDirectory()) throw new Error('Expected regular static site files');
      if (name.startsWith('.')) continue;
      const key = prefix + name;
      if (info.isDirectory()) {
        await walk(path, key + '/', depth + 1);
        continue;
      }
      remaining -= info.size;
      if (remaining < 0) throw new Error('Static site exceeds 16 MiB');
      const type = types.get(extname(name).toLowerCase());
      if (!type) continue;
      const bytes = await readFile(path, { flag: constants.O_RDONLY | constants.O_NOFOLLOW });
      if (bytes.length !== info.size) throw new Error('Static site file changed during preparation');
      assets.set(key, { type, bytes });
    }
  }
  if (!(await lstat(root)).isDirectory()) throw new Error('Expected a static site directory');
  await walk(root, '/', 1);
  if (!assets.has('/index.html')) throw new Error('Static website requires index.html at the root');

  return {
    handler(req, res) {
      if (req.headers.host !== '127.0.0.1:' + req.socket.localPort) return res.writeHead(400).end();
      if (!['GET', 'HEAD'].includes(req.method)) return res.writeHead(405, { allow: 'GET, HEAD' }).end();
      let key;
      try {
        key = decodeURIComponent(req.url.split('?', 1)[0]);
      } catch {
        return res.writeHead(400).end();
      }
      const asset = assets.get(key.endsWith('/') ? key + 'index.html' : key);
      if (!asset) return res.writeHead(404, headers).end();
      res.writeHead(200, { ...headers, 'content-type': asset.type, 'content-length': asset.bytes.length });
      res.end(asset.bytes);
    },
  };
}
