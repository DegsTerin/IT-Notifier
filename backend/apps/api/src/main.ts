// Verify the approved release before importing application dependencies.
if (import.meta.main) {
  if (process.env.RUNTIME_PROFILE === 'persistent-local') {
    const { verifyInstalled } = await import('@it-notifier/infrastructure/artifact');
    verifyInstalled('api', process.env.DB_RUNTIME_REVISION ?? '');
  }
  const { createDatabaseFor, runProcess } = await import('@it-notifier/infrastructure/runtime');
  const { apiRuntime } = await import('./runtime.js');
  await runProcess('api', process.env, apiRuntime(createDatabaseFor('api')), () => process.exit(1));
}
