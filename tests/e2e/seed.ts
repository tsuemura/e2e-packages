// A seed script as a project would have one: `node seed.ts <name>` adds an item
// without the page and prints `{"id": <n>}`.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const port = readFileSync(join(import.meta.dirname, '.e2e', 'tmp', 'port'), 'utf8');
const response = await fetch(`http://127.0.0.1:${port}/__seed`, {
  method: 'POST',
  body: JSON.stringify({ name: process.argv[2] }),
});
if (!response.ok) throw new Error(`seeding answered ${response.status}`);
console.log(await response.text());
