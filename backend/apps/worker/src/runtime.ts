import { MessageChannel } from 'node:worker_threads';
import { once } from 'node:events';
import { prometheus } from '@it-notifier/infrastructure/prometheus';
import { startPolling } from './polling.js';
import { checkReadiness } from '@it-notifier/application';
import { loadWorkerConfig } from '@it-notifier/infrastructure';
import type { createDatabase, Compose } from '@it-notifier/infrastructure/runtime';

function keepAlive() {
  const channel = new MessageChannel();
  channel.port1.ref();
  return async () => {
    const closed = Promise.all([once(channel.port1, 'close'), once(channel.port2, 'close')]);
    channel.port1.close();
    channel.port2.close();
    await closed;
  };
}

type Release = () => void | Promise<void>;

export function workerRuntime(open: typeof createDatabase, hold: () => Release = keepAlive): Compose {
  return async (env, limits, report) => {
    const config = loadWorkerConfig(env);
    const database = await open(config.databaseUrl, env, limits, report);
    let stopping = false;
    let release: Release | undefined;
    let releasing: Promise<void> | undefined;

    function stopHolding() {
      stopping = true;
      if (release) {
        const dispose = release;
        release = undefined;
        releasing = Promise.resolve(dispose());
      }
      return releasing;
    }
    return {
      async start() {
        const result = await checkReadiness(database.probe);
        if (stopping) return;
        if (result !== 'ready') throw new Error('Worker database check failed.');
        release = database.monitoring ? startPolling(database.monitoring, report, prometheus(fetch, env.MONITOR_WINDOWS_GATEWAY)) : hold();
      },
      async close() {
        await Promise.all([stopHolding(), database.close()]);
      },
      forceClose() {
        try {
          // The lifecycle owner reports one failure for the entire shutdown.
          void stopHolding()?.catch(() => {});
        } finally {
          database.forceClose();
        }
      },
    };
  };
}
