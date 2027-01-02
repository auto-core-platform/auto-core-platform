import { describe, expect, it } from 'vitest';
import * as path from 'node:path';
import { ESLint } from 'eslint';

const eslint = new ESLint({
  cwd: path.resolve(import.meta.dirname, '..'),
  overrideConfigFile: 'eslint.fast.config.mjs',
});

const IMPORT = "import { beforeEach, it, vi } from 'vitest';\n";

async function report(code: string, filePath = 'src/not-on-disk.spec.ts') {
  const [{ messages }] = await eslint.lintText(code, { filePath });
  return messages.map(({ ruleId, line }) => `${ruleId}:${line}`);
}

describe('unit specs stay on Vitest (AUT-4971)', () => {
  it('reports Jest in unit specs and support files, but not in E2E specs', async () => {
    const code =
      "import { expect } from '@jest/globals';\nexpect(jest.fn()).toBeDefined();\n";
    const expected = ['no-restricted-imports:1', 'no-restricted-globals:2'];

    expect(await report(code)).toEqual(expected);
    expect(await report(code, 'src/not-on-disk.test-util.ts')).toEqual(
      expected,
    );
    expect(await report(code, 'test/not-on-disk.e2e-spec.ts')).toEqual([]);
  }, 30_000);

  it('reports a test function that is not imported', async () => {
    expect(await report("describe('a', () => {});\n")).toEqual([
      'no-restricted-globals:1',
    ]);
  }, 30_000);

  it.each([
    'export type Spy = jest.Mock;',
    'beforeEach(() => vi.fn().mockReset());',
    "beforeEach(() => vi.spyOn(console, 'log'));",
    'let a: unknown;beforeEach(() => (a = vi.fn()));',
    "it.each([[1], 2])('%s', () => {});",
    "it.each([[1], undefined] as const)('%s', () => {});",
    "vi.spyOn(console, 'log').mockImplementation();",
    "it('a', (done) => done());",
  ])(
    'reports a Jest habit: %s',
    async (code) => {
      expect(await report(`${IMPORT}${code}\n`)).toEqual([
        'no-restricted-syntax:2',
      ]);
    },
    30_000,
  );

  it.each([
    'beforeEach(() => vi.clearAllMocks());',
    'beforeEach(() => {\n  vi.fn().mockReset();\n});',
    "it.each([[1], [2], ...[[3]]])('%s', () => {});",
    "it.each(['a', 'b'])('%s', () => {});",
    "vi.spyOn(console, 'log').mockImplementation(() => undefined);",
  ])(
    'accepts: %s',
    async (code) => {
      expect(await report(`${IMPORT}${code}\n`)).toEqual([]);
    },
    30_000,
  );
});
