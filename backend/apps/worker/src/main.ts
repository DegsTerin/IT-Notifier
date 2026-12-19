import { createDatabase, runProcess } from '@it-notifier/infrastructure/runtime';
import { workerRuntime } from './runtime.js';

if (import.meta.main) {
  await runProcess('worker', process.env, workerRuntime(createDatabase), () => process.exit(1));
}
