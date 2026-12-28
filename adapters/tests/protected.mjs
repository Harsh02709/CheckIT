// Private import fixture. Neither credentials nor headers appear in responses.
import { createServer } from 'node:http';

const token = process.env.CHECKIT_TEST_BEARER;
export const server = createServer((req, res) => {
  const granted = Boolean(token) && req.headers.authorization === 'Bearer ' + token;
  if (req.url === '/health') {
    res.writeHead(200, { 'content-type': 'application/json' });
    return res.end('{"ready":true}');
  }
  res.writeHead(granted ? 200 : 401, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ granted }));
});
server.listen(Number(process.env.PORT ?? 3000), '127.0.0.1');
