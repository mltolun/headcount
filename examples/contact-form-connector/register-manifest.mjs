// Register the connector's manifest once, and again after changing it. Run:
// HEADCOUNT_URL=https://... HEADCOUNT_TOKEN=hcs_... node examples/contact-form-connector/register-manifest.mjs
import { pathToFileURL } from 'node:url';
import { HeadcountConnectClient } from '../../sdk/headcount-connect/index.mjs';
import { CONTACT_MANIFEST } from './connector.mjs';

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const { HEADCOUNT_URL, HEADCOUNT_TOKEN } = process.env;
  if (!HEADCOUNT_URL || !HEADCOUNT_TOKEN) throw new Error('Set HEADCOUNT_URL and HEADCOUNT_TOKEN.');
  const client = new HeadcountConnectClient({ url: HEADCOUNT_URL, token: HEADCOUNT_TOKEN });
  const result = await client.putManifest(CONTACT_MANIFEST);
  console.log(JSON.stringify(result, null, 2));
}
