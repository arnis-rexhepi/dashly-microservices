// Turns every JSON Schema into a TypeScript type, so Node services get compile-time
// types that always match the schemas the Go and Python services validate against.
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compile } from 'json-schema-to-typescript';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const eventsDir = join(root, 'schemas', 'events');
const outDir = join(root, 'src', 'generated');
mkdirSync(outDir, { recursive: true });

const common = JSON.parse(readFileSync(join(root, 'schemas', 'common.json'), 'utf8'));
const options = { bannerComment: '', additionalProperties: false, format: false };

// Point every reference to a shared definition at its named TypeScript type instead of
// copying it, so `Address` is declared once and reused everywhere.
function useNamedTypes(node) {
  if (Array.isArray(node)) return node.map(useNamedTypes);
  if (!node || typeof node !== 'object') return node;
  if (typeof node.$ref === 'string' && node.$ref.includes('#/$defs/')) {
    const { $ref, ...rest } = node;
    return { ...useNamedTypes(rest), tsType: $ref.split('/').pop() };
  }
  return Object.fromEntries(Object.entries(node).map(([k, v]) => [k, useNamedTypes(v)]));
}

const blocks = [];
for (const [name, def] of Object.entries(common.$defs)) {
  blocks.push(await compile(useNamedTypes({ ...def, title: name }), name, options));
}
const files = readdirSync(eventsDir)
  .filter((f) => f.endsWith('.json'))
  .sort();
for (const file of files) {
  const schema = useNamedTypes(JSON.parse(readFileSync(join(eventsDir, file), 'utf8')));
  delete schema.$id;
  blocks.push(await compile(schema, schema.title, options));
}

const banner = '/* Generated from schemas/ by `pnpm generate`. Do not edit by hand. */';
writeFileSync(join(outDir, 'events.ts'), `${banner}\n\n${blocks.join('\n')}`);
console.log(
  `Generated ${Object.keys(common.$defs).length} shared types and ${files.length} event types`,
);
