export type RuntimeEvent =
  | 'api.started' | 'api.start_failed'
  | 'worker.poll_failed' | 'worker.started' | 'worker.start_failed'
  | 'database.pool_error'
  | 'runtime.shutdown_started' | 'runtime.shutdown_completed' | 'runtime.shutdown_failed';

export type Report = (event: RuntimeEvent) => void;

export function runtimeReporter(
  component: 'api' | 'worker',
  write: (line: string) => void = (line) => process.stdout.write(line),
): Report {
  return (event) => {
    const level = event.endsWith('_failed') || event === 'database.pool_error' ? 'error' : 'info';
    write(JSON.stringify({ timestamp: new Date().toISOString(), level, component, event }) + '\n');
  };
}
