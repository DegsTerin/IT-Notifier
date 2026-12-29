import { notificationOrigin } from './notification-routes.js';
import { deviceFlow } from './device-flow.js';
import { loadApiConfig } from '@it-notifier/infrastructure';
import type { createDatabase, Compose } from '@it-notifier/infrastructure/runtime';
import { buildApi } from './app.js';

export function apiRuntime(open: typeof createDatabase, build = buildApi): Compose {
  return async (env, limits, report) => {
    const config = loadApiConfig(env);
    let stopping = false;
    if (env.PUSH_API_ENABLED === 'yes' && env.RUNTIME_PROFILE !== 'isolated-test') throw new Error('Push development access denied.');
    const origin = notificationOrigin(env, config.port);
    const database = await open(config.databaseUrl, env, limits, report);
    let notifications: Awaited<ReturnType<typeof import('@it-notifier/infrastructure/push').openPushApi>> | undefined;
    try {
      if (origin) {
        const { openPushApi } = await import('@it-notifier/infrastructure/push');
        notifications = await openPushApi(env);
      }
      const app = build({
        ...(database.snapshot ? { privateApi: {
          snapshot: database.snapshot, ...(notifications ? {} : { auth: deviceFlow(env) }),
        } } : {}),
        ...(notifications && origin ? { notifications: { store: notifications.registry, origin } } : {}),
        readinessProbe: async () => {
          if (stopping) return false;
          const available = await database.probe();
          return !stopping && available;
        },
      });
      return {
        async start() {
          await app.listen({ host: config.host, port: config.port });
        },
        async close() {
          stopping = true;
          await Promise.all([app.close(), database.close(), notifications?.close()]);
        },
        forceClose() {
          stopping = true;
          database.forceClose();
          app.server.closeAllConnections();
        },
      };
    } catch {
      database.forceClose();
      await notifications?.close();
      throw new Error('API composition failed.');
    }
  };
}
