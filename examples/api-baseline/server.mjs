// Atlas inventory. No package install, persistence, or outbound requests.
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';

const items = new Map([
  ['/items/42', { id: 42, name: 'Canvas pannier', stock: { available: 12, reserved: 3 } }],
  ['/items/43', { id: 43, name: 'Handlebar bag', stock: { available: 5, reserved: 0 } }],
]);

export function inventory(request, response) {
  const { pathname } = new URL(request.url, 'http://localhost');
  const item = pathname === '/health' ? { ok: true } : items.get(pathname);
  response.writeHead(item ? 200 : 404, { 'content-type': 'application/json' });
  response.end(JSON.stringify(item ?? { error: 'item_not_found' }));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  createServer(inventory).listen(3000, '0.0.0.0');
}
