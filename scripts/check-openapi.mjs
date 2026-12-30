// Check that docs/openapi.json matches the API response types without leaving the working copy changed.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';

const file = 'docs/openapi.json';
const original = readFileSync(file, 'utf8');
try {
  execFileSync('npm', ['run', 'openapi:schemas'], { stdio: 'pipe' });
  if (readFileSync(file, 'utf8') !== original) {
    writeFileSync(file, original);
    console.error('docs/openapi.json is out of date. Run npm run openapi:schemas and commit the result.');
    process.exit(1);
  }
} catch (error) {
  writeFileSync(file, original);
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}
