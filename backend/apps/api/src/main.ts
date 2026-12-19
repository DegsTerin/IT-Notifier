import { createDatabase, runProcess } from '@it-notifier/infrastructure/runtime';
import { apiRuntime } from './runtime.js';

if (import.meta.main) {
  await runProcess('api', process.env, apiRuntime(createDatabase), () => process.exit(1));
}
