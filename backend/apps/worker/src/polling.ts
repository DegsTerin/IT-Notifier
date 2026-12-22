import { pollOnce, type MonitoringStore } from '@it-notifier/application';
import { prometheus } from '@it-notifier/infrastructure/prometheus';
import type { Report } from '@it-notifier/infrastructure/runtime';

export function startPolling(store: MonitoringStore, report: Report, collect = prometheus()) {
  const controller = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  let pending: Promise<void>;
  function tick() {
    const start = performance.now();
    pending = pollOnce(store, collect, controller.signal)
      .catch(() => { if (!controller.signal.aborted) report('worker.poll_failed'); })
      .finally(() => {
        if (controller.signal.aborted) return;
        const elapsed = performance.now() - start;
        // Drop missed slots instead of replaying them in a burst.
        timer = setTimeout(tick, 15_000 - (elapsed % 15_000));
      });
  }
  tick();
  return () => {
    controller.abort();
    clearTimeout(timer);
    return pending;
  };
}
