import { pushDispatcher } from '@it-notifier/application';
import { openPushWorker } from '@it-notifier/infrastructure/push';
import { runProcess, type Compose } from '@it-notifier/infrastructure/runtime';

// Independent development entry point. The monitoring worker never imports this loop.
export const pushRuntime: Compose = async env => {
  const { queue, send, close } = await openPushWorker(env);
  const dispatcher = pushDispatcher(queue, send, () => console.error('push.delivery_failed'));
  let timer: NodeJS.Timeout | undefined;
  let stopped = false;
  async function tick() {
    await dispatcher.tick();
    if (!stopped) timer = setTimeout(tick, 5000);
  }
  return {
    async start() { void tick(); },
    async close() { stopped = true; clearTimeout(timer); await dispatcher.stop(); await close(); },
    forceClose() { stopped = true; clearTimeout(timer); void dispatcher.stop(); },
  };
};

if (import.meta.main) await runProcess('worker', process.env, pushRuntime, () => process.exit(1));
