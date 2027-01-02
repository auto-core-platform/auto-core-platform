import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  checkSources,
  findBrowserFiles,
  findForbiddenDependencies,
  findForbiddenEnv,
  findForbiddenImports,
  findForbiddenSystemPackages,
} from './check-no-browser.mjs';

const apiRoot = path.resolve(import.meta.dirname, '..');

describe('backend browser guard', () => {
  it('finds no browser import and no browser production dependency in core-api', () => {
    expect(checkSources(apiRoot)).toEqual([]);
  });

  it.each([
    "import { chromium } from 'playwright';",
    "import type { Page } from 'playwright-core';",
    "const browser = await import('puppeteer');",
    "const core = require('puppeteer-core');",
    "import '@playwright/test';",
  ])('negative control: reports %s', (source) => {
    expect(findForbiddenImports(source)).toHaveLength(1);
  });

  it('negative control: reports a transitive browser dependency with its chain', () => {
    const lockfile = {
      packages: {
        'apps/api': { dependencies: { wrapper: '1' } },
        'node_modules/wrapper': { dependencies: { 'playwright-core': '1' } },
        'node_modules/playwright-core': {},
      },
    };

    expect(findForbiddenDependencies(lockfile, 'apps/api')).toEqual([
      'wrapper > playwright-core',
    ]);
  });

  it('ignores browser packages that only development dependencies reach', () => {
    const lockfile = {
      packages: {
        'apps/api': {
          dependencies: { tool: '1' },
          devDependencies: { playwright: '1' },
        },
        'node_modules/tool': {
          peerDependencies: { playwright: '1' },
          peerDependenciesMeta: { playwright: { optional: true } },
        },
        'node_modules/playwright': { dev: true },
      },
    };

    expect(findForbiddenDependencies(lockfile, 'apps/api')).toEqual([]);
  });

  it('negative control: reports browser files and packages in a file tree', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'no-browser-'));
    try {
      mkdirSync(path.join(root, 'ms-playwright'));
      mkdirSync(path.join(root, 'bin'));
      writeFileSync(path.join(root, 'bin', 'headless_shell'), '');
      mkdirSync(path.join(root, 'node_modules', 'playwright-core'), {
        recursive: true,
      });
      mkdirSync(path.join(root, 'node_modules', 'pdfjs-dist'));

      expect(findBrowserFiles(root).sort()).toEqual(
        ['bin/headless_shell', 'ms-playwright', 'node_modules/playwright-core']
          .map((file) => path.join(root, file))
          .sort(),
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('negative control: reports browser system packages and environment', () => {
    expect(
      findForbiddenSystemPackages(
        'Package: libc6\n\nPackage: libnss3\nStatus: install ok installed\n',
      ),
    ).toEqual(['libnss3']);
    expect(
      findForbiddenEnv({ PLAYWRIGHT_BROWSERS_PATH: '/x', NODE_ENV: 'test' }),
    ).toEqual(['PLAYWRIGHT_BROWSERS_PATH']);
  });
  it('runs its checks when called as a script', () => {
    const run = spawnSync(
      process.execPath,
      [path.join(apiRoot, 'scripts/check-no-browser.mjs')],
      { encoding: 'utf8' },
    );

    expect(run.stdout).toContain('check-no-browser: ok (sources)');
  });
});
