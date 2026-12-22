import {
  loadApiConfig,
  loadWorkerConfig,
  type ApiConfig,
  type RuntimeEnvironment,
  type WorkerConfig,
} from '@it-notifier/infrastructure';

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false;
type Expect<T extends true> = T;

type Environment = Expect<Equal<RuntimeEnvironment, Readonly<Record<string, string | undefined>>>>;
type Api = Expect<Equal<ApiConfig, Readonly<{ host: '127.0.0.1'; port: number; databaseUrl: string }>>>;
type Worker = Expect<Equal<WorkerConfig, Readonly<{ databaseUrl: string }>>>;
type ApiLoader = Expect<Equal<typeof loadApiConfig, (environment: RuntimeEnvironment) => ApiConfig>>;
type WorkerLoader = Expect<Equal<typeof loadWorkerConfig, (environment: RuntimeEnvironment) => WorkerConfig>>;

declare const environment: Record<string, string | undefined>;
const api = loadApiConfig(environment);
const worker = loadWorkerConfig(environment);

// @ts-expect-error The API loader requires an explicit environment.
loadApiConfig();
// @ts-expect-error The Worker loader requires an explicit environment.
loadWorkerConfig();
// @ts-expect-error Environment values must be strings or undefined.
loadApiConfig({ API_PORT: 4321 });
// @ts-expect-error A database URL must be supplied as text.
loadWorkerConfig({ DATABASE_URL: false });
// @ts-expect-error The Worker has no HTTP host.
worker.host;
// @ts-expect-error The Worker has no HTTP port.
worker.port;
// @ts-expect-error The host is readonly even for the same literal.
api.host = '127.0.0.1';
// @ts-expect-error The API port is readonly.
api.port = 4321;
// @ts-expect-error The API database URL is readonly.
api.databaseUrl = 'changed';
// @ts-expect-error The Worker database URL is readonly.
worker.databaseUrl = 'changed';
