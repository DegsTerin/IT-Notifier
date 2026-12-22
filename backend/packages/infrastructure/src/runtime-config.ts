import { readFileSync } from 'node:fs';
import { URL } from 'node:url';

export type RuntimeEnvironment = Readonly<Record<string, string | undefined>>;

export type ApiConfig = Readonly<{
  host: '127.0.0.1';
  port: number;
  databaseUrl: string;
}>;

export type WorkerConfig = Readonly<{
  databaseUrl: string;
}>;

function required(value: string | undefined, name: string): string {
  if (value === undefined || value === '') throw new Error(name + ' is required.');
  if (typeof value !== 'string') throw new Error(name + ' is invalid.');
  return value;
}

function isDatabaseUrl(value: string): boolean {
  if (value !== value.trim() || /\p{Cc}/u.test(value) || value.includes('#')) return false;

  // Check for an empty port or extra path segments before URL normalisation.
  const authority = /^postgres(?:ql)?:\/\/([^/?]+)\/[^/?]+(?:\?|$)/i.exec(value)?.[1];
  if (!authority || authority.endsWith(':')) return false;

  const url = URL.parse(value);
  if (!url?.hostname || url.port === '0') return false;
  try {
    const database = decodeURIComponent(url.pathname.slice(1));
    return database.trim().length > 0 && !/\p{Cc}/u.test(database);
  } catch {
    return false;
  }
}

function readDatabaseUrl(environment: RuntimeEnvironment): string {
  const directory = environment.CREDENTIALS_DIRECTORY;
  if (directory && environment.RUNTIME_PROFILE === 'persistent-local') {
    if (environment.DATABASE_URL !== undefined || !directory.startsWith('/run/credentials/')) {
      throw new Error('Ambiguous database credential.');
    }
    const url = readFileSync(directory + '/database-url', 'utf8').trimEnd();
    if (!isDatabaseUrl(url)) throw new Error('Invalid database credential.');
    return url;
  }
  const value = required(environment.DATABASE_URL, 'DATABASE_URL');
  if (!isDatabaseUrl(value)) throw new Error('DATABASE_URL is invalid.');
  return value;
}

export function loadApiConfig(environment: RuntimeEnvironment): ApiConfig {
  const databaseUrl = readDatabaseUrl(environment);
  const rawPort = required(environment.API_PORT, 'API_PORT');
  const port = Number(rawPort);
  if (!/^[0-9]+$/.test(rawPort) || port < 1 || port > 65535) {
    throw new Error('API_PORT is invalid.');
  }
  return Object.freeze({ host: '127.0.0.1', port, databaseUrl });
}

export function loadWorkerConfig(environment: RuntimeEnvironment): WorkerConfig {
  return Object.freeze({ databaseUrl: readDatabaseUrl(environment) });
}
