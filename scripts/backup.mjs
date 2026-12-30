// Exports the D1 database to a timestamped SQL file for backup.
// Usage: npm run backup -- [--local] [--out dir] [--dry-run]
// Restore notes are in docs/configuration.md#backups-and-restore.
import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

const args = process.argv.slice(2);
const local = args.includes('--local');
const dryRun = args.includes('--dry-run');
const outIndex = args.indexOf('--out');
const outDir = outIndex >= 0 ? args[outIndex + 1] : 'backups';
if (!outDir) {
  console.error('--out needs a directory.');
  process.exit(2);
}
mkdirSync(outDir, { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const file = join(outDir, `headcount-${local ? 'local' : 'remote'}-${stamp}.sql`);
const where = local ? ['--local', '--env', 'local'] : ['--remote', '--env='];
const command = ['d1', 'export', 'headcount-db', ...where, '--output', file];
if (dryRun) {
  console.log(`npx wrangler ${command.join(' ')}`);
  process.exit(0);
}
const res = spawnSync('npx', ['wrangler', ...command], {
  stdio: 'inherit',
  shell: process.platform === 'win32',
});
if (res.status !== 0) process.exit(res.status ?? 1);
console.log(`Backup written to ${file}`);
