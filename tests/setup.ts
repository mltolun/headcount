/// <reference types="@cloudflare/vitest-plugin/types" />
import { applyD1Migrations, env, type D1Migration } from 'cloudflare:test';

// Each test file gets its own isolated D1 database; apply the schema and the demo history once.
const testEnv = env as unknown as { DB: D1Database; TEST_MIGRATIONS: D1Migration[]; TEST_SEEDS: D1Migration[] };
await applyD1Migrations(testEnv.DB, testEnv.TEST_MIGRATIONS);
await applyD1Migrations(testEnv.DB, testEnv.TEST_SEEDS, 'test_seeds');
