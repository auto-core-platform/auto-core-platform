import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'

import {
  hasScreenshotOrNa,
  isUiComponentPath,
  runUiScreenshotsCheckCli,
  verifyUiScreenshots,
} from './ui-screenshots-check.mjs'

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')

test('Scenario 1: fails and lists Foo.tsx when UI tsx changes without image or n/a line', () => {
  const result = verifyUiScreenshots({
    changedPaths: ['apps/core-web/src/pages/x/Foo.tsx'],
    prBody: '## Summary\nUpdated Foo page\n\n## Screenshots\n<!-- paste here -->\n',
  })

  assert.equal(result.ok, false)
  assert.deepEqual(result.uiFiles, ['apps/core-web/src/pages/x/Foo.tsx'])

  const errors = []
  const exitCode = runUiScreenshotsCheckCli(
    { baseRef: 'main', prBody: '## Summary\nUpdated Foo page', repoRoot: REPO_ROOT },
    {
      changedPaths: ['apps/core-web/src/pages/x/Foo.tsx'],
      logError: (msg) => errors.push(msg),
    },
  )

  assert.equal(exitCode, 1)
  assert.equal(errors.length, 1)
  assert.match(errors[0], /Foo\.tsx/)
  assert.match(errors[0], /Screenshots: n\/a/)
  assert.match(errors[0], /image|screenshot/i)
})

test('Scenario 2: passes when PR body contains markdown image, img tag, or GitHub attachment URL', () => {
  const changedPaths = ['apps/core-web/src/pages/x/Foo.tsx']

  for (const prBody of [
    '![before](https://github.com/user-attachments/assets/abc-123)',
    '<img width="800" alt="after" src="https://github.com/user-attachments/assets/abc-123" />',
    'https://github.com/user-attachments/assets/abc-123',
  ]) {
    const result = verifyUiScreenshots({ changedPaths, prBody })
    assert.equal(result.ok, true, `Expected pass for body: ${prBody}`)
  }
})

test('Scenario 3: passes with Screenshots: n/a – <reason> and fails without reason', () => {
  const changedPaths = ['apps/core-web/src/pages/x/Foo.tsx']

  assert.equal(
    verifyUiScreenshots({
      changedPaths,
      prBody: 'Screenshots: n/a – copy-only change',
    }).ok,
    true,
  )

  assert.equal(
    verifyUiScreenshots({
      changedPaths,
      prBody: 'Screenshots: n/a - refactor without visual change',
    }).ok,
    true,
  )

  assert.equal(
    verifyUiScreenshots({
      changedPaths,
      prBody: 'Screenshots: n/a –   ',
    }).ok,
    false,
  )

  assert.equal(
    verifyUiScreenshots({
      changedPaths,
      prBody: 'Screenshots: n/a -',
    }).ok,
    false,
  )

  assert.equal(
    hasScreenshotOrNa('<!-- Screenshots: n/a – <reason> -->'),
    false,
  )
})

test('Scenario 3b: passes with Screenshots: Playwright attachments – <names> when changed spec produces them and fails without names', () => {
  const changedPaths = ['apps/core-web/src/pages/x/Foo.tsx', 'apps/core-web/e2e/foo.spec.ts']
  const specSource = `
    import { test } from '@playwright/test';
    test('WHEN Foo opens THEN it renders', async ({ page }, testInfo) => {
      await testInfo.attach('picker-cleared-de-375', { body: await page.screenshot(), contentType: 'image/png' });
      await testInfo.attach('picker-cleared-en-375', { body: await page.screenshot(), contentType: 'image/png' });
    });
  `
  const readHeadFile = () => specSource
  const readBaseFile = () => null
  const cases = [
    ['Screenshots: Playwright attachments – picker-cleared-de-375, picker-cleared-en-375', true],
    ['Screenshots: playwright attachment - picker-cleared-de-375', true],
    ['Screenshots: Playwright attachments: picker-cleared-de-375', true],
    ['Screenshots: Playwright attachments –   ', false],
    ['Screenshots: Playwright attachments', false],
    ['<!-- Screenshots: Playwright attachments – picker-cleared-de-375 -->', false],
  ]
  for (const [prBody, ok] of cases) {
    assert.equal(verifyUiScreenshots({ changedPaths, prBody, readHeadFile, readBaseFile }).ok, ok, prBody)
  }
})

test('Scenario 4: passes without screenshots when only core-web test files change', () => {
  const testOnlyPaths = [
    'apps/core-web/src/pages/x/Foo.test.tsx',
    'apps/core-web/src/pages/x/Foo.spec.tsx',
    'apps/core-web/src/test/TestWrapper.tsx',
    'apps/core-web/src/pages/x/__tests__/Helper.tsx',
  ]

  for (const filePath of testOnlyPaths) {
    assert.equal(isUiComponentPath(filePath), false, `Expected ${filePath} to be excluded`)
  }

  const result = verifyUiScreenshots({
    changedPaths: testOnlyPaths,
    prBody: '',
  })
  assert.equal(result.ok, true)
  assert.deepEqual(result.uiFiles, [])
})

test('Scenario 5 & Anti-criterion: passes when only backend, docs, or .ts files change with empty body', () => {
  const result = verifyUiScreenshots({
    changedPaths: [
      'apps/core-api/src/sales/sales.service.ts',
      'apps/core-web/src/api/useSales.ts',
      'docs/README.md',
    ],
    prBody: '',
  })

  assert.equal(result.ok, true)
  assert.deepEqual(result.uiFiles, [])
})

test('AUT-1057 Scenario 1: fails and names the test when a PR adds a UI WHEN/THEN test without attach', () => {
  const changedPaths = ['apps/core-web/e2e/foo.spec.ts']
  const specSource = `
    import { test, expect } from '@playwright/test';
    test('WHEN user opens Foo THEN heading is visible', async ({ page }) => {
      await expect(page.getByRole('heading')).toBeVisible();
    });
  `
  const result = verifyUiScreenshots({
    changedPaths,
    prBody: 'Screenshots: Playwright attachments – foo-de-1280',
    readHeadFile: () => specSource,
    readBaseFile: () => null,
  })

  assert.equal(result.ok, false)
  assert.equal(result.missingAttachTests.length, 1)
  assert.equal(result.missingAttachTests[0].title, 'WHEN user opens Foo THEN heading is visible')

  const errors = []
  const exitCode = runUiScreenshotsCheckCli(
    {
      baseRef: 'main',
      prBody: 'Screenshots: Playwright attachments – foo-de-1280',
      repoRoot: REPO_ROOT,
    },
    {
      changedPaths,
      readHeadFile: () => specSource,
      readBaseFile: () => null,
      logError: (msg) => errors.push(msg),
    },
  )

  assert.equal(exitCode, 1)
  assert.equal(errors.length, 1)
  assert.match(errors[0], /WHEN user opens Foo THEN heading is visible/)
})

test('ignores a stale screenshot line above the agent description markers', () => {
  const changedPaths = ['apps/core-web/src/pages/x/Foo.tsx', 'apps/core-web/e2e/foo.spec.ts']
  const specSource = `
    import { test } from '@playwright/test';
    test('WHEN user opens Foo THEN heading is visible', async ({ page }, testInfo) => {
      await testInfo.attach('actual-shot-de-1280', { body: await page.screenshot(), contentType: 'image/png' });
    });
  `
  const result = verifyUiScreenshots({
    changedPaths,
    prBody: [
      'Screenshots: Playwright attachments – stale-{1280,375}',
      '<!-- CURSOR_AGENT_PR_BODY_BEGIN -->',
      'Screenshots: Playwright attachments – actual-shot-de-1280',
      '<!-- CURSOR_AGENT_PR_BODY_END -->',
    ].join('\n'),
    readHeadFile: () => specSource,
    readBaseFile: () => null,
  })

  assert.equal(result.ok, true)
  assert.deepEqual(result.unmatchedAttachments, [])
})

test('AUT-1057 Scenario 2: fails when PR body names an attachment no changed test produces', () => {
  const changedPaths = ['apps/core-web/src/pages/x/Foo.tsx', 'apps/core-web/e2e/foo.spec.ts']
  const specSource = `
    import { test } from '@playwright/test';
    test('WHEN user opens Foo THEN heading is visible', async ({ page }, testInfo) => {
      await testInfo.attach('actual-shot-de-1280', { body: await page.screenshot(), contentType: 'image/png' });
    });
  `
  const result = verifyUiScreenshots({
    changedPaths,
    prBody: 'Screenshots: Playwright attachments – actual-shot-de-1280, nonexistent-shot-375',
    readHeadFile: () => specSource,
    readBaseFile: () => null,
  })

  assert.equal(result.ok, false)
  assert.deepEqual(result.unmatchedAttachments, ['nonexistent-shot-375'])

  const errors = []
  const exitCode = runUiScreenshotsCheckCli(
    {
      baseRef: 'main',
      prBody: 'Screenshots: Playwright attachments – nonexistent-shot-375',
      repoRoot: REPO_ROOT,
    },
    {
      changedPaths,
      readHeadFile: () => specSource,
      readBaseFile: () => null,
      logError: (msg) => errors.push(msg),
    },
  )

  assert.equal(exitCode, 1)
  assert.match(errors[0], /nonexistent-shot-375/)
})

test('AUT-1057 Scenario 2b: fails when PR body names Playwright attachments without any changed e2e spec', () => {
  const result = verifyUiScreenshots({
    changedPaths: ['apps/core-web/src/pages/x/Foo.tsx'],
    prBody: 'Screenshots: Playwright attachments – phantom-shot-375',
  })

  assert.equal(result.ok, false)
  assert.deepEqual(result.unmatchedAttachments, ['phantom-shot-375'])
})

test('AUT-1057 Scenario 3: passes when PR body says Screenshots: n/a – <reason> even with WHEN/THEN without attach', () => {
  const changedPaths = ['apps/core-web/src/pages/x/Foo.tsx', 'apps/core-web/e2e/foo.spec.ts']
  const specSource = `
    import { test } from '@playwright/test';
    test('WHEN user opens Foo THEN redirect happens', async ({ page }) => {
      await page.goto('/foo');
    });
  `
  const result = verifyUiScreenshots({
    changedPaths,
    prBody: 'Screenshots: n/a – redirect-only behaviour, no visual state',
    readHeadFile: () => specSource,
    readBaseFile: () => null,
  })

  assert.equal(result.ok, true)
})

test('AUT-1057 Scenario 4: passes when a template attach (${...}) or local attach helper matches the body name', () => {
  const changedPaths = ['apps/core-web/src/pages/x/Foo.tsx', 'apps/core-web/e2e/foo.spec.ts']
  const specSource = `
    import { test, type Page, type TestInfo } from '@playwright/test';

    async function expectDraftFits(page: Page, testInfo: TestInfo, attachmentName: string) {
      await testInfo.attach(attachmentName, { body: await page.screenshot(), contentType: 'image/png' });
    }

    test('WHEN Foo renders at multiple widths THEN it fits', async ({ page }, testInfo) => {
      for (const width of [375, 1280]) {
        await testInfo.attach(\`foo-panel-\${width}\`, { body: await page.screenshot(), contentType: 'image/png' });
      }
      await expectDraftFits(page, testInfo, 'foo-draft-de-375');
    });
  `
  const result = verifyUiScreenshots({
    changedPaths,
    prBody: 'Screenshots: Playwright attachments – foo-panel-375, foo-panel-1280, foo-draft-de-375',
    readHeadFile: () => specSource,
    readBaseFile: () => null,
  })

  assert.equal(result.ok, true)
  assert.deepEqual(result.missingAttachTests, [])
  assert.deepEqual(result.unmatchedAttachments, [])
})

test('AUT-1057 Anti-criterion: untouched legacy WHEN/THEN tests without attach do not fail the check', () => {
  const changedPaths = ['apps/core-web/e2e/legacy.spec.ts']
  const baseSpec = `
    import { test, expect } from '@playwright/test';
    test('WHEN legacy page opens THEN old heading is visible', async ({ page }) => {
      await expect(page.getByRole('heading')).toBeVisible();
    });
  `
  const headSpec = `
    import { test, expect } from '@playwright/test';
    test('WHEN legacy page opens THEN old heading is visible', async ({ page }) => {
      await expect(page.getByRole('heading')).toBeVisible();
    });

    test('WHEN new button is clicked THEN dialog is visible', async ({ page }, testInfo) => {
      await testInfo.attach('new-dialog-de-1280', { body: await page.screenshot(), contentType: 'image/png' });
    });
  `
  const result = verifyUiScreenshots({
    changedPaths,
    prBody: 'Screenshots: Playwright attachments – new-dialog-de-1280',
    readHeadFile: () => headSpec,
    readBaseFile: () => baseSpec,
  })

  assert.equal(result.ok, true)
  assert.deepEqual(result.missingAttachTests, [])
  assert.deepEqual(result.unmatchedAttachments, [])
})

test('Anti-criterion: build.yaml passes PR_BODY only via env and never interpolates it into shell', () => {
  const workflow = readFileSync(path.join(REPO_ROOT, '.github/workflows/build.yaml'), 'utf8')

  assert.match(workflow, /node \.github\/scripts\/ui-screenshots-check\.mjs/)
  assert.match(workflow, /npm run ui-screenshots-check:test/)

  // Verify no run: block interpolates pull_request.body directly into shell
  const runBlocks = [...workflow.matchAll(/^\s*run:\s*\|?\s*\n((?:\s{10,}.*\n?)*)/gm)]
  for (const match of runBlocks) {
    assert.doesNotMatch(match[1], /github\.event\.pull_request\.body/)
  }
})
