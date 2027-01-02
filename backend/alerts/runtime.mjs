import { privateDispatcher } from '@it-notifier/application';
import { webPushSender } from '../packages/infrastructure/dist/push-transport.js';
import { collect, snapshot } from './collect.mjs';
import { alertStore } from './store.mjs';

// Run independently from the host being monitored. A failed public read does
// not imply that any individual service is down.
export async function watchdog() {
  const data = await snapshot(AbortSignal.timeout(4500),true).catch(()=>null);
  return {at:Math.floor(Date.now()/30000)*30000, checkedAt:data?.checkedAt,
    services:[],resources:{available:true,rows:[]}};
}

export function startAlerts({pool,authority,config,policy,independent=false,vapid,report}) {
  if (typeof report!=='function') throw Error('Missing delivery failure reporter');
  const store = alertStore(pool,authority,independent ? 'watchdog-v1' : 'monitoring-v3');
  const send = webPushSender(vapid.publicKey,vapid.privateKey,vapid.contact);
  const dispatcher = privateDispatcher(store.queue,send,()=>report('delivery_failed'));
  const timers = new Set();
  const tasks = new Set();
  let stopped = false;
  function schedule(fn,ms,reason) {
    async function run() {
      if (stopped) return;
      const task = fn();
      tasks.add(task);
      try { await task; } catch { report(reason); }
      finally {
        tasks.delete(task);
        if (!stopped) {
          const timer = setTimeout(()=>{ timers.delete(timer); void run(); },ms-Date.now()%ms);
          timers.add(timer);
        }
      }
    }
    void run();
  }
  schedule(async()=>store.commit(independent ? await watchdog() : await collect(config),policy),30000,'collection_failed');
  schedule(()=>dispatcher.tick(),5000,'delivery_failed');
  return async () => {
    stopped = true;
    for (const timer of timers) clearTimeout(timer);
    await dispatcher.stop();
    await Promise.allSettled(tasks);
  };
}
