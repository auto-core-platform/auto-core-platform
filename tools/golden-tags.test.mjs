import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { checkGoldenTags, GOLDEN_TAGS, isPrSelected, listTaggedTests, PR_GREP, SMOKE_TAG } from './golden-tags-lib.mjs'

function spec(file, line, tags, projects = ['chromium']) {
  return { title: `t${line}`, file, line, tags, tests: projects.map((projectName) => ({ projectName })) }
}

const report = {
  suites: [
    {
      file: 'a.spec.ts',
      specs: [spec('a.spec.ts', 3, ['golden-auth', 'golden-stock'])],
      suites: [{ title: 'group', file: 'a.spec.ts', specs: [spec('a.spec.ts', 9, ['smoke'], ['chromium', 'chromium-pwa'])] }],
    },
    { file: 'b.spec.ts', specs: [spec('b.spec.ts', 4, []), spec('b.spec.ts', 8, ['mobile'], ['chromium-mobile'])] },
  ],
}

const minimums = Object.fromEntries([...GOLDEN_TAGS, SMOKE_TAG].map((tag) => [tag, 0]))

test('flattens the listing per project and normalizes tags to @tag', () => {
  const entries = listTaggedTests(report)
  assert.equal(entries.length, 5)
  assert.deepEqual(entries[0], {
    project: 'chromium',
    file: 'a.spec.ts',
    line: 3,
    title: 't3',
    titlePath: ['t3'],
    tags: ['@golden-auth', '@golden-stock'],
  })
  assert.deepEqual(
    entries.filter(isPrSelected).map((entry) => `${entry.project}:${entry.line}`),
    ['chromium:3', 'chromium:9', 'chromium-pwa:9'],
  )
  assert.deepEqual(entries[1].titlePath, ['group', 't9'])
})

test('passes, counting each tag once per project, and notes counts above the minimum', () => {
  const result = checkGoldenTags(listTaggedTests(report), { minimums: { ...minimums, '@smoke': 1 } }, [
    'chromium',
    'chromium-pwa',
  ])
  assert.deepEqual(result.errors, [])
  assert.equal(result.counts['@smoke'], 2)
  assert.equal(result.counts['@golden-auth'], 1)
  assert.equal(result.selectedCount, 3)
  assert.equal(result.notes.length, 3)
})

test('fails when a golden path drops below its minimum or a baseline entry is missing', () => {
  const { '@golden-vehicle': _dropped, ...withoutVehicle } = minimums
  const result = checkGoldenTags(listTaggedTests(report), { minimums: { ...withoutVehicle, '@golden-auth': 2 } }, [
    'chromium',
  ])
  assert.equal(result.errors.length, 2)
  assert.match(result.errors[0], /@golden-auth: 1 tests, baseline minimum is 2/)
  assert.match(result.errors[1], /@golden-vehicle has no minimum/)
})

test('fails on an unknown golden tag and on a project without a PR test', () => {
  const typo = { suites: [{ file: 'c.spec.ts', specs: [spec('c.spec.ts', 5, ['golden-stok', 'smoke'])] }] }
  const result = checkGoldenTags(listTaggedTests(typo), { minimums }, ['chromium', 'chromium-mobile'])
  assert.equal(result.errors.length, 2)
  assert.match(result.errors[0], /c\.spec\.ts:5 uses unknown tag @golden-stok/)
  assert.match(result.errors[1], /chromium-mobile has no @golden-\*\/@smoke test/)
})

test('the PR grep selects every golden tag and @smoke, and the baseline lists exactly those tags', () => {
  const grep = new RegExp(PR_GREP)
  for (const tag of [...GOLDEN_TAGS, SMOKE_TAG]) assert.ok(grep.test(tag), tag)
  assert.ok(!grep.test('@mobile'))
  const baseline = JSON.parse(readFileSync(new URL('./golden-tags-baseline.json', import.meta.url), 'utf8'))
  assert.deepEqual(Object.keys(baseline.minimums).sort(), [...GOLDEN_TAGS, SMOKE_TAG].sort())
})
