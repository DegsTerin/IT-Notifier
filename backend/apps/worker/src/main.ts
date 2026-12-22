// Verify the approved release before importing application dependencies.
if (import.meta.main) {
  if (process.env.RUNTIME_PROFILE === 'persistent-local') {
    const { verifyInstalled } = await import('@it-notifier/infrastructure/artifact');
    verifyInstalled('worker', process.env.DB_RUNTIME_REVISION ?? '');
  }
  const { createDatabaseFor, runProcess } = await import('@it-notifier/infrastructure/runtime');
  const { workerRuntime } = await import('./runtime.js');
  await runProcess('worker', process.env, workerRuntime(createDatabaseFor('worker')), () => process.exit(1));
}
