// Copies the demo restaurants from the monorepo's seed/demo-data.json into this
// service's seed/restaurants.json, which ships inside the Docker image.
// Run after changing the demo data: pnpm --filter @dashly/restaurant seed:sync
import { readFileSync, writeFileSync } from 'node:fs';

const source = new URL('../../../seed/demo-data.json', import.meta.url);
const target = new URL('../seed/restaurants.json', import.meta.url);

const { restaurants } = JSON.parse(readFileSync(source, 'utf8'));
writeFileSync(target, `${JSON.stringify({ restaurants }, null, 2)}\n`);
process.stdout.write(`Copied ${restaurants.length} restaurants to seed/restaurants.json\n`);
