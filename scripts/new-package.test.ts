import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { createPackage } from './new-package.ts';

const roots: string[] = [];
function tempRoot(): string {
  const root = mkdtempSync(path.join(tmpdir(), 'new-package-'));
  roots.push(root);
  return root;
}
after(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

describe('createPackage', () => {
  it('writes a package named e2e-<name>', () => {
    const root = tempRoot();

    const target = createPackage('foo-bar', root);

    const manifest = JSON.parse(readFileSync(path.join(target, 'package.json'), 'utf8'));
    assert.equal(manifest.name, 'e2e-foo-bar');
    assert.equal(path.relative(root, target), path.join('packages', 'foo-bar'));
  });

  it('leaves no placeholder in any generated file', () => {
    const target = createPackage('foo', tempRoot());

    for (const entry of readdirSync(target, { recursive: true, withFileTypes: true })) {
      if (!entry.isFile()) continue;
      const text = readFileSync(path.join(entry.parentPath, entry.name), 'utf8');
      assert.doesNotMatch(text, /__[A-Z][A-Z_]*__/, entry.name);
    }
  });

  it('refuses a package that already exists', () => {
    const root = tempRoot();
    createPackage('foo', root);

    assert.throws(() => createPackage('foo', root), /already exists/);
  });

  it('refuses a directory that already exists without a package in it', () => {
    const root = tempRoot();
    mkdirSync(path.join(root, 'packages', 'foo'), { recursive: true });

    assert.throws(() => createPackage('foo', root), /already exists/);
  });

  for (const name of ['Foo', 'foo_bar', 'foo/bar', '-foo', '', 'e2e-foo', '../foo']) {
    it(`refuses the invalid name "${name}"`, () => {
      const root = tempRoot();

      assert.throws(() => createPackage(name, root), /invalid name/);
      assert.deepEqual(readdirSync(root), []);
    });
  }
});
