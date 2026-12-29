import { notificationRoutes } from './notification-routes.js';
import type { DeviceRegistry } from '@it-notifier/application';
import { publicMonitoringRoutes, authRoutes, type PrivateApi } from './monitoring-routes.js';
import Fastify, { type FastifyInstance } from 'fastify';
import { checkReadiness, type ReadinessProbe } from '@it-notifier/application';
import { healthRoutes, type LivenessResponse, type ReadinessResponse } from '@it-notifier/contracts';

export type ApiDependencies = Readonly<{
  readinessProbe: ReadinessProbe;
  privateApi?: PrivateApi | Pick<PrivateApi, 'snapshot'>;
  notifications?: { store: DeviceRegistry; origin: string };
}>;

export function buildApi({ readinessProbe, privateApi, notifications }: ApiDependencies): FastifyInstance {
  if (typeof readinessProbe !== 'function') throw new Error('A readiness probe is required.');
  const app = Fastify({
    logger: false,
    logController: new Fastify.LogController({ disableRequestLogging: true }),
    exposeHeadRoutes: false,
    frameworkErrors(_error, _request, reply) {
      // Bad URL components can fail before the request hook and route error handler.
      reply.hijack();
      reply.raw.writeHead(400, { 'Cache-Control': 'no-store', 'Content-Type': 'application/json' });
      reply.raw.end(JSON.stringify({ error: 'invalid-request' }));
    },
  });

  app.addHook('onRequest', async (_request, reply) => {
    reply.header('Cache-Control', 'no-store');
  });
  app.setNotFoundHandler((_request, reply) => reply.code(404).send({ error: 'not-found' }));
  app.setErrorHandler((error, _request, reply) => {
    const code = error instanceof Error && 'statusCode' in error ? error.statusCode : undefined;
    if (typeof code === 'number' && Number.isInteger(code) && code >= 400 && code < 500) {
      return reply.code(code).send({ error: 'invalid-request' });
    }
    return reply.code(500).send({ error: 'internal-error' });
  });

  app.get<{ Reply: LivenessResponse }>(healthRoutes.live, async () => ({ status: 'live' as const }));
  app.get<{ Reply: ReadinessResponse }>(healthRoutes.ready, async (_request, reply) => {
    const ready = (await checkReadiness(readinessProbe)) === 'ready';
    return reply.code(ready ? 200 : 503).send({ status: ready ? 'ready' : 'not-ready' });
  });
  if (privateApi) {
    publicMonitoringRoutes(app, privateApi);
    if (!notifications && 'auth' in privateApi) authRoutes(app, privateApi);
  }
  if (notifications) notificationRoutes(app, notifications.store, notifications.origin);
  return app;
}
