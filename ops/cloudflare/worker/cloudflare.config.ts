import { bindings, defineConfig } from 'cf/config';
import * as entrypoint from './index.js' with { type: 'cf-worker' };

const id = process.env.IT_NOTIFIER_VPC_ID;
if (!id) throw new Error('Set IT_NOTIFIER_VPC_ID to the private HTTP service ID.');

export default defineConfig({
  worker: {
    name: 'it-notifier-api',
    entrypoint,
    compatibilityDate: '2026-12-21',
    // Keep the original endpoint during the Pages cutover and rollback window.
    domains: ['it-notifier-api.degsterin.com'],
    workersDev: true,
    previewUrls: false,
    observability: {
      enabled: true,
      headSamplingRate: 0.05,
      traces: { enabled: true, headSamplingRate: 0.05 },
    },
    env: { API: bindings.vpcService({ id }) },
  },
});
