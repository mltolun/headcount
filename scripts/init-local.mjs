// Creates .dev.vars for local development with random secrets. Never changes an existing file.
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

const created = !existsSync('.dev.vars');
if (created) {
  const values = {
    SESSION_SECRET: randomBytes(32).toString('hex'),
    SETUP_CODE: randomBytes(18).toString('base64url'),
    SIGNALS_TOKEN: randomBytes(32).toString('hex'),
  };
  let text = readFileSync('.dev.vars.example', 'utf8');
  for (const [name, value] of Object.entries(values))
    text = text.replace(new RegExp(`^${name}=.*$`, 'm'), `${name}=${value}`);
  writeFileSync('.dev.vars', text, { mode: 0o600 });
  console.log('Created .dev.vars.');
} else {
  console.log('.dev.vars already exists, so it was left as it is.');
}

const code = /^SETUP_CODE=(.+)$/m.exec(readFileSync('.dev.vars', 'utf8'))?.[1].trim();
if (code) console.log(`\nTo create your passcode, start Headcount and open:\nhttp://localhost:8787/#setup=${code}`);
