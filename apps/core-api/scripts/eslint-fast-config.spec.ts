import { describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { ESLint, type Linter } from 'eslint';
import tseslint from 'typescript-eslint';

const CORE_API_ROOT = path.resolve(import.meta.dirname, '..');
const PREFIX = '@typescript-eslint/';

function needsTypes(rule: string): boolean {
  if (!rule.startsWith(PREFIX)) return false;
  const { rules } = tseslint.plugin as unknown as {
    rules: Record<
      string,
      { meta?: { docs?: { requiresTypeChecking?: boolean } } }
    >;
  };
  return (
    rules[rule.slice(PREFIX.length)]?.meta?.docs?.requiresTypeChecking === true
  );
}

function severity(setting: Linter.RuleEntry | undefined): unknown {
  return Array.isArray(setting) ? setting[0] : setting;
}

describe('fast backend ESLint config', () => {
  const full = new ESLint({ cwd: CORE_API_ROOT });
  const fast = new ESLint({
    cwd: CORE_API_ROOT,
    overrideConfigFile: 'eslint.fast.config.mjs',
  });

  it.each([
    'src/health.controller.ts',
    'src/health.controller.spec.ts',
    'test/tenant-test-utils.ts',
  ])(
    'keeps every rule without type information for %s',
    async (file) => {
      const fullConfig = (await full.calculateConfigForFile(
        file,
      )) as Linter.Config;
      const fastConfig = (await fast.calculateConfigForFile(
        file,
      )) as Linter.Config;
      const rules = Object.entries(fullConfig.rules ?? {});
      const syntactic = rules.filter(([rule]) => !needsTypes(rule));

      expect(syntactic.length).toBeGreaterThan(50);
      for (const [rule, setting] of syntactic) {
        expect([rule, fastConfig.rules?.[rule]]).toEqual([rule, setting]);
      }
      for (const [rule] of rules.filter(([name]) => needsTypes(name))) {
        expect([rule, severity(fastConfig.rules?.[rule])]).toEqual([rule, 0]);
      }
    },
    30_000,
  );

  it('still reports raw SQL, and does not load the TypeScript project', async () => {
    const config = (await fast.calculateConfigForFile(
      'src/health.controller.ts',
    )) as Linter.Config;
    expect(config.languageOptions?.parserOptions).toMatchObject({
      projectService: false,
    });

    const [result] = await fast.lintText(
      'export const run = (tx: { $queryRaw: unknown }) => tx.$queryRaw;\n',
      { filePath: 'src/not-on-disk.ts' },
    );
    expect(result.messages.map((message) => message.ruleId)).toEqual([
      'no-restricted-syntax',
    ]);
  }, 30_000);
});

describe('backend formatting check', () => {
  const { scripts } = JSON.parse(
    fs.readFileSync(path.join(CORE_API_ROOT, 'package.json'), 'utf8'),
  ) as { scripts: Record<string, string> };

  it('runs in CI and covers all application code', () => {
    const workflow = fs.readFileSync(
      path.join(CORE_API_ROOT, '../../.github/workflows/build.yaml'),
      'utf8',
    );
    expect(workflow).toMatch(
      /^ {8}run: npm run format:check --workspace=core-api$/m,
    );
    expect(scripts['format:check']).toBe(
      scripts.format.replace('--write', '--check'),
    );
    // The whole command, so that no further exception slips in.
    expect(scripts['format:check']).toBe(
      'prettier --check --ignore-path .prettierignore "src/**/*.ts" "!src/**/*.spec.ts" "!src/**/*.spec.support.ts"',
    );
  });
});
