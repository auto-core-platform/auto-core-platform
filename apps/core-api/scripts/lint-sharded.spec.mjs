import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildEslintArgs, listLintFiles, selectLintShard } from './lint-sharded.mjs';

const apiDirectory = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

function withTempDirectory(run) {
  const directory = mkdtempSync(path.join(tmpdir(), 'lint-sharded-'));
  try {
    run(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

test('lists every TypeScript file below src, test and scripts', () => {
  const expected = ['src', 'test', 'scripts'].flatMap((root) =>
    readdirSync(path.join(apiDirectory, root), { recursive: true })
      .filter((file) => file.endsWith('.ts'))
      .map((file) => `${root}/${file.replaceAll('\\', '/')}`),
  );

  assert.ok(expected.length > 0);
  assert.deepEqual(listLintFiles(), expected.sort());
});

for (const count of [2, 3]) {
  test(`${count} parts equal the full list without overlap`, () => {
    const parts = Array.from({ length: count }, (_, index) => selectLintShard(`${index + 1}/${count}`));

    // A file in two parts would appear twice here, a missing file not at all.
    assert.deepEqual(parts.flat().sort(), listLintFiles());
  });
}

test('lints everything through the glob when no part is set', () => {
  assert.deepEqual(buildEslintArgs(undefined), ['{src,test,scripts}/**/*.ts']);
});

test('rejects a malformed or out-of-range part', () => {
  for (const value of ['', '1', '0/2', '3/2', '1/0', 'a/b', '1/2/3']) {
    assert.throws(() => selectLintShard(value), RangeError, value);
  }
});

test('rejects an empty part and a directory without files', () => {
  withTempDirectory((directory) => {
    assert.throws(() => selectLintShard('1/1', directory), /No files to lint in part 1\/1/);

    mkdirSync(path.join(directory, 'src'));
    writeFileSync(path.join(directory, 'src/only.ts'), 'export {};\n');
    assert.deepEqual(selectLintShard('1/2', directory), ['src/only.ts']);
    assert.throws(() => selectLintShard('2/2', directory), /No files to lint in part 2\/2/);
  });
});
