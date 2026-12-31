import { createServer } from 'node:http';
import { createLokiCheck } from './loki-readiness.mjs';

// The Tunnel reaches only this loopback ingress. The Worker owns public CORS.
const pages = 'https://degsterin.github.io';
const customPages = 'https://it-notifier.degsterin.com';
const routes = new Map([
  ['/health/live', 'GET'],
  ['/api/v1/monitoring/snapshot', 'GET'],
  ['/api/v1/auth/device/start', 'POST'],
  ['/api/v1/auth/device/poll', 'POST'],
  ['/api/v1/auth/logout', 'POST'],
]);
let start = performance.now();
let requests = 0;

export async function relay(req, res, checkLoki) {
  const end = status => res.writeHead(status, { 'Cache-Control': 'no-store' }).end();
  const path = req.url;
  if (!routes.has(path) || req.method !== routes.get(path)) return end(404);
  const origin = req.headers.origin;
  if (origin !== pages && !(origin === customPages && req.method === 'GET')) return end(403);
  if (req.headers['transfer-encoding'] || Number(req.headers['content-length'] ?? 0) !== 0) return end(400);
  if (performance.now() - start >= 60000) { start = performance.now(); requests = 0; }
  if (++requests > 240) return end(429);
  const headers = { Origin: origin };
  // PUBLIC: /api/v1/monitoring/snapshot does not require Bearer token
  const isPublicSnapshot = path === '/api/v1/monitoring/snapshot' && req.method === 'GET';
  if (!isPublicSnapshot && path !== '/health/live' && !path.endsWith('/device/start')) {
    if (!/^Bearer [\w-]{43}$/.test(req.headers.authorization ?? '')) return end(401);
    headers.Authorization = req.headers.authorization;
  }
  try {
    const budget = AbortSignal.timeout(3900);
    const response = await fetch('http://127.0.0.1:41828' + path, {
      method: req.method, headers, redirect: 'error', signal: budget,
    });
    if (response.status === 204 && path.endsWith('/logout')) return end(204);
    const size = Number(response.headers.get('content-length'));
    const limit = path.endsWith('/snapshot') ? 16384 : 1024;
    if (!Number.isInteger(size) || size < 1 || size > limit ||
        response.headers.get('content-type')?.split(';')[0] !== 'application/json') {
      await response.body?.cancel();
      return end(503);
    }
    let bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.length !== size) return end(503);
    if (checkLoki && isPublicSnapshot && response.status === 200) {
      const snapshot = JSON.parse(bytes);
      const reading = await checkLoki(snapshot.checkedAt, budget);
      if (reading) {
        const extended = Buffer.from(JSON.stringify({ ...snapshot, lokiReadiness: reading }));
        if (extended.length <= limit) bytes = extended;
      }
    }
    res.writeHead(response.status, {
      'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Content-Length': bytes.length,
    }).end(bytes);
  } catch { return end(503); }
}

if (import.meta.main) {
  const checkLoki = process.argv.includes('--loki') ? createLokiCheck() : null;
  const server = createServer({ requestTimeout: 5000, headersTimeout: 5000 },
    (req, res) => relay(req, res, checkLoki));
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => server.close());
  server.listen(41827, '127.0.0.1');
}
