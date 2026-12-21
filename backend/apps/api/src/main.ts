import { createDatabaseFor, runProcess } from '@it-notifier/infrastructure/runtime';
import { apiRuntime } from './runtime.js';

if (import.meta.main) {
  await runProcess('api', process.env, apiRuntime(createDatabaseFor('api')), () => process.exit(1));
}
