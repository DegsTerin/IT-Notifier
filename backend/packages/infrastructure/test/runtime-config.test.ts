import { describe, expect, it } from 'vitest';
import { loadApiConfig, loadWorkerConfig } from '../src/index.js';

const databaseUrl = 'postgresql://db.invalid:5432/example';
const environment = Object.freeze({ DATABASE_URL: databaseUrl, API_PORT: '4321' });

describe('API configuration', () => {
  it('keeps the API on loopback and returns only the required settings', () => {
    const config = loadApiConfig({ ...environment, API_HOST: '0.0.0.0', HOST: '::' });
    expect(config).toStrictEqual({ host: '127.0.0.1', port: 4321, databaseUrl });
    expect(Object.isFrozen(config)).toBe(true);
    expect(Reflect.set(config, 'host', '0.0.0.0')).toBe(false);
  });

  it.each(['1', '00080', '65535'])('accepts decimal port %s', (port) => {
    expect(loadApiConfig({ ...environment, API_PORT: port }).port).toBe(Number(port));
  });

  it.each([undefined, ''])('requires an explicit port (%#)', (port) => {
    expect(() => loadApiConfig({ ...environment, API_PORT: port })).toThrow(/^API_PORT is required\.$/);
  });

  it.each([' ', ' 80', '80 ', '80\n', '0', '000', '-1', '+1', '1.5', '1e3', '0xff', '65536', 'abc'])(
    'rejects invalid ports (%#)',
    (port) => {
      expect(() => loadApiConfig({ ...environment, API_PORT: port })).toThrow(/^API_PORT is invalid\.$/);
    },
  );

  it('validates the database URL before the port', () => {
    expect(() => loadApiConfig({})).toThrow(/^DATABASE_URL is required\.$/);
    expect(() => loadApiConfig({ DATABASE_URL: 'invalid' })).toThrow(/^DATABASE_URL is invalid\.$/);
  });
});

describe('Worker configuration', () => {
  it('requires no HTTP settings and ignores invalid API ports', () => {
    const config = loadWorkerConfig({ DATABASE_URL: databaseUrl });
    expect(config).toStrictEqual({ databaseUrl });
    expect(loadWorkerConfig({ ...environment, API_PORT: 'invalid' })).toStrictEqual(config);
    expect(Object.isFrozen(config)).toBe(true);
    expect(Reflect.set(config, 'databaseUrl', 'changed')).toBe(false);
  });
});

describe.each([loadApiConfig, loadWorkerConfig])('%s', (load) => {
  it('returns independent results and leaves the input unchanged', () => {
    const first = load(environment);
    const second = load(environment);
    expect(first).toStrictEqual(second);
    expect(first).not.toBe(second);
    expect(environment).toStrictEqual({ DATABASE_URL: databaseUrl, API_PORT: '4321' });
  });

  it.each([
    'postgres://db.invalid/example',
    'postgresql://[::1]:5432/example',
    'postgresql://db.invalid/my%20database?application_name=example',
  ])('preserves the original URL (%#)', (url) => {
    expect(load({ ...environment, DATABASE_URL: url, TEST_DATABASE_URL: 'unused' }).databaseUrl).toBe(url);
  });

  it.each([undefined, ''])('never falls back to TEST_DATABASE_URL (%#)', (value) => {
    const input = { ...environment, DATABASE_URL: value, TEST_DATABASE_URL: databaseUrl };
    expect(() => load(input)).toThrow(/^DATABASE_URL is required\.$/);
  });

  it.each([
    '   ',
    ' ' + databaseUrl,
    databaseUrl + ' ',
    'postgres://db.in\nvalid/example',
    'postgres://db.invalid/ex\u0000ample',
    'https://db.invalid/example',
    'postgres:example',
    'postgres:///example',
    'postgres://db.invalid',
    'postgres://db.invalid/',
    'postgres://db.invalid/%20',
    'postgres://db.invalid/ex%00ample',
    'postgres://db.invalid/%zz',
    'postgres://db.invalid/example/extra',
    'postgres://db.invalid/extra/../example',
    'postgres://db.invalid:/example',
    'postgres://db.invalid:0/example',
    'postgres://db.invalid:65536/example',
    'postgres://db.invalid:bad/example',
    databaseUrl + '#',
    databaseUrl + '#fragment',
  ])('rejects an invalid database URL (%#)', (url) => {
    expect(() => load({ ...environment, DATABASE_URL: url })).toThrow(/^DATABASE_URL is invalid\.$/);
  });

  it('discards the original parser error and all input details', () => {
    const input = { ...environment, DATABASE_URL: 'postgres://user:synthetic-marker@db.invalid:bad/db' };
    const error = (() => {
      try {
        load(input);
      } catch (caught) {
        return caught;
      }
    })();
    expect(error).toBeInstanceOf(Error);
    expect(error).not.toHaveProperty('cause');
    expect(error).not.toHaveProperty('input');
    expect(String(error)).toBe('Error: DATABASE_URL is invalid.');
    expect(JSON.stringify(error)).toBe('{}');
  });
});
