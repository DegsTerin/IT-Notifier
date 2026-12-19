import type { RuntimeEnvironment } from './runtime-config.js';
import { runtimeReporter, type Report } from './runtime-events.js';
import { loadRuntimeLimits, type RuntimeLimits } from './runtime-limits.js';

export interface RuntimeService {
  start(): Promise<void>;
  close(): Promise<void>;
  forceClose(): void;
}

export type Compose = (
  env: RuntimeEnvironment,
  limits: RuntimeLimits,
  report: Report,
) => Promise<RuntimeService>;

export function createShutdown(
  service: RuntimeService,
  deadlineMs: number,
  report: Report,
  terminate: () => void,
) {
  let stopping: Promise<void> | undefined;
  return () => {
    stopping ??= new Promise<void>((resolve) => {
      const deadline = performance.now() + deadlineMs;
      let finished = false;
      let timer: ReturnType<typeof setTimeout>;
      function finish(ok: boolean) {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        if (ok && performance.now() < deadline) {
          report('runtime.shutdown_completed');
        } else {
          try {
            service.forceClose();
          } catch {
            // Report a single sanitised failure even when forced cleanup throws.
          } finally {
            report('runtime.shutdown_failed');
            terminate();
          }
        }
        resolve();
      }
      function supervise() {
        if (finished) return;
        const remaining = deadline - performance.now();
        if (remaining <= 0) return finish(false);
        timer = setTimeout(supervise, Math.ceil(remaining));
      }
      report('runtime.shutdown_started');
      supervise();
      void Promise.resolve().then(() => {
        if (finished || performance.now() >= deadline) return finish(false);
        return service.close();
      }).then(() => finish(performance.now() < deadline), () => finish(false));
    });
    return stopping;
  };
}

export async function runProcess(
  component: 'api' | 'worker',
  env: RuntimeEnvironment,
  compose: Compose,
  terminate: () => void,
): Promise<void> {
  const report = runtimeReporter(component);
  try {
    const limits = loadRuntimeLimits(env);
    const service = await compose(env, limits, report);
    const shutdown = createShutdown(service, limits.shutdownMs, report, terminate);
    let stopping = false;
    function stop() {
      stopping = true;
      return shutdown().finally(() => {
        process.off('SIGINT', stop);
        process.off('SIGTERM', stop);
      });
    }
    process.on('SIGINT', stop);
    process.on('SIGTERM', stop);
    try {
      await service.start();
      if (!stopping) report(component === 'api' ? 'api.started' : 'worker.started');
    } catch {
      if (stopping) return;
      process.exitCode = 1;
      report(component === 'api' ? 'api.start_failed' : 'worker.start_failed');
      await stop();
    }
  } catch {
    process.exitCode = 1;
    report(component === 'api' ? 'api.start_failed' : 'worker.start_failed');
  }
}
