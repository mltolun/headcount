// Writes the response schemas in docs/openapi.json from the types in src/shared/api.ts.
import { readFileSync, writeFileSync } from 'node:fs';
import { createGenerator } from 'ts-json-schema-generator';

const FILE = 'docs/openapi.json';
const { definitions } = createGenerator({
  path: 'src/shared/api.ts',
  tsconfig: 'tsconfig.json',
  type: 'ApiResponses',
  skipTypeCheck: true,
}).createSchema('ApiResponses');

const text = JSON.stringify(definitions).replaceAll('#/definitions/', '#/components/schemas/');
const { ApiResponses, ...schemas } = JSON.parse(text);
const doc = JSON.parse(readFileSync(FILE, 'utf8'));
doc.components.schemas = schemas;
for (const [route, schema] of Object.entries(ApiResponses.properties)) {
  const [method, path] = route.split(' ');
  for (const [status, response] of Object.entries(doc.paths[path][method.toLowerCase()].responses)) {
    const json = status.startsWith('2') && response.content?.['application/json'];
    if (json) json.schema = schema;
  }
}
writeFileSync(FILE, `${JSON.stringify(doc, null, 2)}\n`);
