import Fastify from 'fastify';
import { openResourceReader } from '@it-notifier/infrastructure';

const origin = 'http://127.0.0.1:4173';
const path = '/api/v1/incidents';
export function resourceApi(read: () => Promise<unknown>) {
  const app = Fastify({logger:false,exposeHeadRoutes:false});
  app.get(path,async (req,reply) => {
    reply.header('Cache-Control','no-store');
    if (req.raw.url !== path || req.raw.socket.remoteAddress !== '127.0.0.1' ||
      req.headers.host !== '127.0.0.1:41839' || req.headers.origin !== origin ||
      req.headers.cookie || req.headers.authorization) return reply.code(403).send({error:'forbidden'});
    reply.header('Access-Control-Allow-Origin',origin).header('Vary','Origin');
    try { return await read(); }
    catch { return reply.code(503).send({error:'history-unavailable'}); }
  });
  return app;
}

async function main() {
  const reader = await openResourceReader(process.env);
  const app = resourceApi(reader.read);
  app.addHook('onClose',reader.close);
  await app.listen({host:'127.0.0.1',port:41839});
  const stop = () => { void app.close(); };
  process.once('SIGTERM',stop);
  process.once('SIGINT',stop);
}
if (import.meta.main) await main().catch(() => { console.error('resources.api_failed'); process.exitCode=1; });
