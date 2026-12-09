import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from '@jest/globals';

const apiRoot = resolve(import.meta.dirname, '..');
const tscBin = resolve(apiRoot, '../../node_modules/@typescript/native/bin/tsc');
const tempDirectories: string[] = [];

/** Compiles a fixture with the options of tsconfig.build.json (the config `npm run build` uses). */
function buildFixture(source: string) {
  const directory = mkdtempSync(join(tmpdir(), 'core-api-build-gate-'));
  tempDirectories.push(directory);
  writeFileSync(join(directory, 'fixture.ts'), source);
  writeFileSync(
    join(directory, 'tsconfig.json'),
    JSON.stringify({
      extends: join(apiRoot, 'tsconfig.build.json'),
      compilerOptions: {
        rootDir: '.',
        outDir: './dist',
        tsBuildInfoFile: './dist/tsconfig.build.tsbuildinfo',
        types: [],
      },
      include: ['./fixture.ts'],
      exclude: [],
    }),
  );
  const result = spawnSync(process.execPath, [tscBin, '-p', join(directory, 'tsconfig.json')], {
    encoding: 'utf8',
  });
  const dist = join(directory, 'dist');
  const emitted = existsSync(dist) ? readdirSync(dist).filter((file) => file.endsWith('.js')) : [];
  return { status: result.status, output: result.stdout, emitted, dist };
}

afterEach(() => {
  for (const directory of tempDirectories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe('core-api build type-error gate', () => {
  it('exits non-zero and emits no JavaScript when a type error exists', () => {
    const result = buildFixture("export const value: number = 'not a number';\n");
    expect(result.status).not.toBe(0);
    expect(result.output).toContain('TS2322');
    expect(result.emitted).toEqual([]);
  });

  it('exits zero and emits JavaScript for valid code', () => {
    const result = buildFixture('export const value: number = 1;\n');
    expect(result.status).toBe(0);
    expect(result.emitted).toEqual(['fixture.js']);
  });

  it('keeps the incremental build info inside dist/', () => {
    const result = buildFixture('export const value: number = 1;\n');
    expect(existsSync(join(result.dist, 'tsconfig.build.tsbuildinfo'))).toBe(true);
  });
});
