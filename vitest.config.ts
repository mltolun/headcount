import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-plugin';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const migrations = await readD1Migrations('./migrations');
const seeds = await readD1Migrations('./seeds');

const alias = { '@shared': fileURLToPath(new URL('./src/shared', import.meta.url).href) };

export default defineConfig({
  test: {
    coverage: {
      provider: 'istanbul',
      include: ['src/**/*.{ts,tsx}'],
      reporter: ['text-summary', 'html'],
      thresholds: {
        'src/worker/**': { lines: 85, statements: 85 },
        'src/shared/**': { lines: 90, statements: 90 },
      },
    },
    projects: [
      {
        resolve: { alias },
        plugins: [
          cloudflareTest({
            wrangler: { configPath: './wrangler.jsonc' },
            remoteBindings: false,
            miniflare: {
              bindings: {
                APP_PASSWORD: 'test-passcode',
                SESSION_SECRET: 'test-session-secret-0123456789abcdef0123456789abcdef',
                SIGNALS_TOKEN: 'test-signals-token-of-32-characters',
                TEST_MIGRATIONS: migrations,
                TEST_SEEDS: seeds,
              },
            },
          }),
        ],
        test: {
          name: 'worker',
          include: ['tests/*.test.ts'],
          setupFiles: ['./tests/setup.ts'],
          testTimeout: 30_000,
          hookTimeout: 30_000,
        },
      },
      {
        resolve: { alias },
        test: { name: 'client', environment: 'node', include: ['tests/client/*.test.ts'] },
      },
    ],
  },
});
