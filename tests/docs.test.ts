import { describe, expect, it } from 'vitest';
import { APP_VERSION } from '@shared/catalog';
import configuration from '../docs/configuration.md?raw';
import openapi from '../docs/openapi.json';
import lock from '../package-lock.json';
import pkg from '../package.json';
import wrangler from '../wrangler.jsonc?raw';
import { app } from '../src/worker/app';

const normalizePath = (path: string) => path.replace(/:([A-Za-z0-9_]+)/g, '{$1}');

describe('project files', () => {
  it('describes exactly the routes the Worker serves', () => {
    const served = app.routes
      .filter((r) => r.method !== 'ALL')
      .map((r) => `${r.method} ${r.path.replace(/:(\w+)/g, '{$1}')}`);
    const described = Object.entries(openapi.paths).flatMap(([path, methods]) =>
      Object.keys(methods).map((m) => `${m.toUpperCase()} ${path}`),
    );
    expect(described.sort()).toEqual([...new Set(served)].sort());
  });

  it('uses one version everywhere', () => {
    const versions = [APP_VERSION, openapi.info.version, lock.version, lock.packages[''].version];
    expect(versions).toEqual(versions.map(() => pkg.version));
  });

  it('loads every value in .dev.vars during local development', () => {
    // Wrangler loads only the listed secrets once there is a list, which would drop the optional ones.
    expect(wrangler.slice(wrangler.indexOf('"env"'))).not.toContain('"secrets"');
  });

  it('documents every Worker route in the configuration reference', () => {
    const served = new Set(
      app.routes.filter((r) => r.method !== 'ALL').map((r) => `${r.method} ${normalizePath(r.path)}`),
    );
    const documented = new Set<string>();
    for (const match of configuration.matchAll(/^\| `(GET|POST|PATCH|PUT|DELETE) ([^`?]+)(?:\?[^`]*)?`/gm)) {
      documented.add(`${match[1]} ${normalizePath(match[2]!)}`);
    }
    const groupedConnect = configuration.includes('`/api/connect/v1/…`');
    const missing = [...served].filter(
      (route) => !documented.has(route) && !(groupedConnect && route.includes(' /api/connect/v1/')),
    );
    const unknown = [...documented].filter((route) => !served.has(route));
    expect(unknown).toEqual([]);
    expect(missing).toEqual([]);
  });

  it('gives each queued run its own invocation', () => {
    // Model calls can take two minutes each, so a larger batch could outlast the queue consumer.
    // The dead-letter consumer is deliberately batched (10) because it only logs and acknowledges.
    expect(wrangler.match(/"max_batch_size": \d+/g)).toEqual([
      '"max_batch_size": 1',
      '"max_batch_size": 10',
      '"max_batch_size": 1',
      '"max_batch_size": 10',
    ]);
  });
});
