import { Agent, createServer, get } from 'node:http';
import { isUtf8 } from 'node:buffer';
import { once } from 'node:events';
import { createHash, randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { setTimeout as wait } from 'node:timers/promises';
import { staticSite } from './static.mjs';

export function validateOrigins(urls) {
  if (!Array.isArray(urls) || urls.length !== 2 ||
      !urls.every(url => typeof url === 'string' && /^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/.test(url)
        && Number(url.split(':').at(-1)) <= 65535)) {
    throw new Error('Expected two controller-issued loopback origins');
  }
}

export async function ingest({kind, scenario, urls, manifest}) {
  if (!['api', 'web'].includes(kind)) throw new Error('Unknown project kind');
  if (['zip', 'github'].includes(scenario)) {
    if (kind === 'web') {
      // Only the guarded container entry point enables this profile. Neither
      // the controller nor a request may provide a URL or filesystem root.
      if (process.env.CHECKIT_ISOLATED_WEB !== '1' || urls !== undefined || !manifest) {
        throw new Error('Website imports need a sandboxed browser and a validation manifest');
      }
      const sources = await Promise.all(['/sites/baseline', '/sites/candidate'].map(staticSite));
      return { sources, description: 'Loaded static assets from two read-only website mounts' };
    }
    validateOrigins(urls);
    return { urls, description: 'Using two controller-prepared API origins' };
  }
  if (!['control', 'regression'].includes(scenario) || urls !== undefined) {
    throw new Error('Invalid built-in scenario');
  }
  const sides = ['baseline', scenario === 'control' ? 'baseline' : 'candidate'];
  const sources = await Promise.all(sides.map(async side => {
    const file = kind === 'api' ? 'server.mjs' : 'index.html';
    const source = await readFile(new URL(`../examples/${kind}-${side}/${file}`, import.meta.url));
    const digest = createHash('sha256').update(source).digest('hex');
    const handler = kind === 'api' ?
      (await import(`../examples/api-${side}/server.mjs`)).inventory :
      (req, res) => {
        if (req.url !== '/') return res.writeHead(404).end();
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(source);
      };
    return { digest, handler };
  }));
  return { sources, description: 'Bundled SHA-256 • ' + sources.map(s => s.digest).join(' / ') };
}

// A disposable test credential belongs to exactly one comparison. Built-ins
// never consume a bearer from the user's environment.
export function jobCredential(plan, imported) {
  if (plan.authentication !== 'job-bearer') return undefined;
  const value = imported ? process.env.CHECKIT_TEST_BEARER : randomBytes(32).toString('base64url');
  if (!value || !/^[A-Za-z0-9_-]{43}$/.test(value)) {
    throw new Error('Missing disposable API credential');
  }
  return value;
}

export async function prepare({ urls, sources }, servers, bearer) {
  if (urls) return urls;
  const origins = [];
  for (const source of sources) {
    const server = createServer((req, res) => {
      if (bearer && req.headers.authorization !== 'Bearer ' + bearer) {
        res.writeHead(401, { 'content-type': 'application/json' }).end('{"error":"unauthorized"}');
        return;
      }
      source.handler(req, res);
    });
    servers.push(server);
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    origins.push('http://127.0.0.1:' + server.address().port);
  }
  return origins;
}

// One active socket per origin, reused across requests so the workload does not
// repeatedly benchmark the isolated transport setup. No redirects or proxy bindings.
const pool = new Agent({ keepAlive: true, maxSockets: 1, maxFreeSockets: 1, timeout: 3000 });
export function request(origin, path, timeoutMs, bearer) {
  const target = new URL(path, origin);
  if (target.origin !== origin || target.username || target.password) {
    throw new Error('Requested path leaves test origin');
  }
  return new Promise((resolve, reject) => {
    const req = get(target, {
      headers: bearer ? { authorization: "Bearer " + bearer } : {},
      agent: pool, signal: AbortSignal.timeout(timeoutMs), maxHeaderSize: 16384,
    }, res => {
      const chunks = [];
      let bytes = 0;
      res.on('error', reject);
      res.on('data', chunk => {
        bytes += chunk.length;
        if (bytes > 32768) {
          res.destroy(new Error('Response exceeds 32 KiB'));
        } else {
          chunks.push(chunk);
        }
      });
      res.on('end', () => {
        const data = Buffer.concat(chunks);
        const text = data.toString('utf8');
        if (bearer && text.includes(bearer)) {
          reject(new Error('Response echoed a disposable credential. Evidence discarded.'));
          return;
        }
        resolve({ status: res.statusCode, contentType: res.headers['content-type'] ?? '', text, utf8: isUtf8(data) });
      });
    });
    req.on('error', reject);
  });
}

export async function ready(origin, plan, bearer) {
  const deadline = performance.now() + 5000;
  while (performance.now() < deadline) {
    try {
      const response = await request(origin, plan.readyPath, 1000, bearer);
      if (response.status >= 200 && response.status < 300) return;
    } catch (err) {
      if (!['ECONNREFUSED', 'ECONNRESET', 'ABORT_ERR'].includes(err.code)) throw err;
    }
    await wait(125);
  }
  throw new Error('Application did not return 2xx before the readiness deadline');
}
