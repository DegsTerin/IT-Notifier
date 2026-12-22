import { deviceFlow } from './device-flow.js';
import { loadApiConfig } from '@it-notifier/infrastructure';
import type { createDatabase, Compose } from '@it-notifier/infrastructure/runtime';
import { buildApi } from './app.js';

export function apiRuntime(open: typeof createDatabase, build = buildApi): Compose {
  return async (env, limits, report) => {
    const config = loadApiConfig(env);
    let stopping = false;
    const database = await open(config.databaseUrl, env, limits, report);
    try {
      const app = build({
        ...(database.snapshot ? { privateApi: { snapshot: database.snapshot, auth: deviceFlow(env) } } : {}),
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
          await Promise.all([app.close(), database.close()]);
        },
        forceClose() {
          stopping = true;
          database.forceClose();
          app.server.closeAllConnections();
        },
      };
    } catch {
      database.forceClose();
      throw new Error('API composition failed.');
    }
  };
}
