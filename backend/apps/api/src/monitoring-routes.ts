import type { FastifyInstance, FastifyRequest } from 'fastify';
import { present } from '@it-notifier/application';
import type { Stored } from '@it-notifier/contracts';
import type { deviceFlow } from './device-flow.js';

export interface PrivateApi {
  auth: ReturnType<typeof deviceFlow>;
  snapshot: () => Promise<Stored>;
}

function bearer(request: FastifyRequest) {
  const header = request.headers.authorization;
  return header?.match(/^Bearer ([A-Za-z0-9_-]{43})$/)?.[1] ?? '';
}

// Public, unauthenticated read-only monitoring snapshot. No session, no OAuth,
// no credentials. Administrative routes remain protected in authRoutes.
export function publicMonitoringRoutes(app: FastifyInstance, { snapshot }: Pick<PrivateApi, 'snapshot'>) {
  app.get('/api/v1/monitoring/snapshot', async (_request, reply) => {
    try {
      const result = present(await snapshot());
      if (Buffer.byteLength(JSON.stringify(result)) > 16_384) throw new Error();
      return reply.header('Cache-Control', 'no-store').send(result);
    } catch {
      return reply.code(503).send({ error: 'snapshot-unavailable' });
    }
  });
}

// Protected administrative and operational routes. Require a valid GitHub Device
// Flow session. These remain separate from the public monitoring endpoint.
export function authRoutes(app: FastifyInstance, { auth }: PrivateApi) {
  app.register(async routes => {
    routes.addHook('onRequest', async (request, reply) => {
      if (request.raw.url !== request.routeOptions.url) return reply.code(404).send({ error: 'not-found' });
      if (request.headers.origin !== 'https://degsterin.github.io') {
        return reply.code(403).send({ error: 'forbidden' });
      }
      if (request.headers['transfer-encoding'] || Number(request.headers['content-length'] ?? 0) !== 0) {
        return reply.code(400).send({ error: 'invalid-request' });
      }
    });
    routes.post('/api/v1/auth/device/start', async (_request, reply) => {
      const { status, body } = await auth.start();
      return reply.code(status).send(body);
    });
    routes.post('/api/v1/auth/device/poll', async (request, reply) => {
      const { status, body } = await auth.poll(bearer(request));
      return reply.code(status).send(body);
    });
    routes.post('/api/v1/auth/logout', async (request, reply) => {
      if (!auth.logout(bearer(request))) return reply.code(401).send({ error: 'unauthorised' });
      return reply.code(204).send();
    });
  });
}
