import { cpSync, existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const PLACEHOLDER = '__PACKAGE_NAME__';
const TEMPLATE_DIR = path.join(import.meta.dirname, '..', 'templates', 'package');
const NAME_PATTERN = /^[a-z0-9][a-z0-9-]*$/;

/** The one place a directory name becomes an npm name. */
function npmName(name: string): string {
  return `e2e-${name}`;
}

/** Copies the template to `<root>/packages/<name>` and returns that directory. Throws a one-line Error on a bad name or an existing package. */
export function createPackage(name: string, root: string): string {
  if (!NAME_PATTERN.test(name) || name.startsWith('e2e-')) {
    throw new Error(`invalid name "${name}": use lowercase letters, digits and hyphens, without an "e2e-" prefix`);
  }
  const target = path.join(root, 'packages', name);
  if (existsSync(target)) {
    throw new Error(`packages/${name} already exists`);
  }
  cpSync(TEMPLATE_DIR, target, { recursive: true });
  for (const entry of readdirSync(target, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const file = path.join(entry.parentPath, entry.name);
    writeFileSync(file, readFileSync(file, 'utf8').replaceAll(PLACEHOLDER, npmName(name)));
  }
  return target;
}

if (process.argv[1] === import.meta.filename) {
  const name = process.argv[2];
  try {
    if (name === undefined) throw new Error('usage: pnpm new <name>');
    const target = createPackage(name, path.join(import.meta.dirname, '..'));
    console.log(`created ${path.relative(process.cwd(), target)} (${npmName(name)}); run pnpm install`);
  } catch (error) {
    console.error(`error: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  }
}
