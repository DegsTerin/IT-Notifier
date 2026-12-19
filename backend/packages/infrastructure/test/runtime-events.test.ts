import { expect, it } from 'vitest';
import { runtimeReporter } from '../src/runtime-events.js';

it('emits only the expected lifecycle fields, without underlying error data', () => {
  const lines: string[] = [];
  const report = runtimeReporter('worker', (line) => lines.push(line));
  report('worker.started');
  report('database.pool_error');
  report('runtime.shutdown_failed');
  expect(lines.map((line) => JSON.parse(line))).toStrictEqual(
    ['worker.started', 'database.pool_error', 'runtime.shutdown_failed'].map((event, i) => ({
      timestamp: expect.any(String), level: i === 0 ? 'info' : 'error', component: 'worker', event,
    })),
  );
});
