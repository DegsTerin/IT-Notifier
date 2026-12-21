import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// Run from the compiled backend workspace. Do not initialise the database runtime.
const { buildApi } = await import(pathToFileURL(resolve('apps/api/dist/app.js')).href);
const app = buildApi({
  readinessProbe: async () => { throw new Error('Readiness disabled'); },
});
const origin = 'https://degsterin.github.io';
let start = performance.now();
let requests = 0;

app.addHook('onRequest', async (req, reply) => {
  reply.header('Vary', 'Origin');
  if (req.raw.url !== '/health/live' || req.method !== 'GET') {
    return reply.code(404).send({ error: 'not-found' });
  }
  if (req.headers.origin !== origin) return reply.code(403).send({ error: 'forbidden' });
  reply.header('Access-Control-Allow-Origin', origin);
  if (performance.now() - start >= 60000) {
    start = performance.now();
    requests = 0;
  }
  if (++requests > 240) return reply.code(429).send({ error: 'rate-limited' });
});

for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => app.close());
await app.listen({ host: '127.0.0.1', port: 41827 });
