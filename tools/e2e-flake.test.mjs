import { after, before, beforeEach, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { browserTestGrowth, countTests, newFindings, parseNameStatus, snippetOf, toAnnotation, toFindings, toGrowthNotice, toSummary, toTotals } from './e2e-flake-lib.mjs'

const finding = (line, snippet = 'expect(posts).toEqual', file = 'a.spec.ts') => ({ file, line, rule: 'r', message: 'Poll for it.', snippet, text: snippet })

describe('findings a change adds', () => {
  const atBase = [finding(3), finding(9), finding(5, 'expect(box.x).toBe')]

  it('do not depend on line numbers', () => {
    assert.deepEqual(newFindings([finding(30), finding(90), finding(50, 'expect(box.x).toBe')], atBase, []), [])
  })

  it('are the surplus of a known text, and every other text', () => {
    const added = finding(120)
    const otherText = finding(4, 'expect(gets).toEqual')
    assert.deepEqual(newFindings([finding(3), otherText, finding(9), added], atBase, []), [otherText, added])
  })

  it('do not include findings that moved to another file, but every copy', () => {
    const moved = finding(1, undefined, 'b.spec.ts')
    const copy = finding(2, undefined, 'c.spec.ts')
    assert.deepEqual(newFindings([finding(3), moved], atBase, []), [])
    assert.deepEqual(newFindings([finding(3), moved, copy], atBase, []), [copy])
  })

  it('of a rule with one finding per file are excused by a rename only', () => {
    const inNewFile = [finding(1, 'import', 'new.spec.ts')]
    const inOldFile = [finding(1, 'import', 'old.spec.ts')]
    const deletedAndAdded = [{ before: 'old.spec.ts' }, { after: 'new.spec.ts' }]
    const renamed = [{ before: 'old.spec.ts', after: 'new.spec.ts' }]
    assert.deepEqual(newFindings(inNewFile, inOldFile, deletedAndAdded, new Set(['r'])), inNewFile)
    assert.deepEqual(newFindings(inNewFile, inOldFile, renamed, new Set(['r'])), [])
  })
})

describe('changed files', () => {
  it('come with their names before and after', () => {
    assert.deepEqual(parseNameStatus('M\0m.ts\0A\0a.ts\0D\0d.ts\0R080\0old.ts\0new.ts\0'), [
      { before: 'm.ts', after: 'm.ts' },
      { before: undefined, after: 'a.ts' },
      { before: 'd.ts', after: undefined },
      { before: 'old.ts', after: 'new.ts' },
    ])
  })
})

describe('notice about new browser tests', () => {
  const two = "test('a', () => {})\n  test('b', () => {})\ntest.describe('c', () => {})\ntest.beforeEach(() => {})\n"

  it('counts tests, not groups or hooks', () => {
    assert.equal(countTests(two), 2)
  })

  it('counts new specs and the difference in tests, without helpers and renamed specs', () => {
    const changes = [
      { after: 'new.spec.ts', source: two },
      { before: 'old.spec.ts', after: 'renamed.spec.ts', sourceBefore: two, source: two },
      { before: 'gone.spec.ts', sourceBefore: "test('x', () => {})\n" },
      { after: 'utils/helper.ts', source: two },
    ]
    assert.deepEqual(browserTestGrowth(changes), { files: 1, tests: 1 })
  })

  it('counts every kind of file that Playwright runs', () => {
    const names = ['a.spec.tsx', 'a.spec.mts', 'a.spec.js', 'a.test.ts']
    assert.equal(browserTestGrowth(names.map((after) => ({ after, source: two }))).files, names.length)
  })

  it('stays silent when a change adds no browser test', () => {
    assert.equal(toGrowthNotice({ files: 0, tests: -2 }), undefined)
    assert.match(toGrowthNotice({ files: 1, tests: 3 }), /adds 1 new Playwright spec file\(s\) and 3 browser test\(s\).*component test/)
  })
})

describe('findings', () => {
  const source = 'line one\n  expect(\n    posts,\n  ).toEqual([1])\n'
  const message = { ruleId: 'r', message: 'm', line: 2, column: 3, endLine: 4, endColumn: 12 }

  it('takes the reported text without whitespace differences', () => {
    assert.equal(snippetOf(source, message), 'expect( posts, ).toEqual')
  })

  it('fails on a spec that cannot be parsed', () => {
    const results = [{ filePath: 'a.spec.ts', source, messages: [{ fatal: true, line: 1, message: 'Parsing error' }] }]
    assert.throws(() => toFindings(results, (file) => file), /a\.spec\.ts:1: Parsing error/)
  })
})

describe('report', () => {
  it('escapes annotations', () => {
    assert.equal(
      toAnnotation({ ...finding(7), message: '100%\nnow' }, 'warning'),
      '::warning file=a.spec.ts,line=7,title=Flaky test pattern (r)::100%25%0Anow',
    )
  })

  it('lists every finding with the explanation once', () => {
    const summary = toSummary([finding(3), finding(9)], false)
    assert.match(summary, /2 new flaky test pattern\(s\) in UI specs \(advisory\)/)
    assert.match(summary, /a\.spec\.ts:3/)
    assert.match(summary, /a\.spec\.ts:9/)
    assert.equal(summary.split('Poll for it.').length, 2)
  })

  it('sums up what is left per rule', () => {
    assert.equal(toTotals([finding(3), finding(9), finding(1, 'x', 'b.spec.ts')]), '3 known flaky test pattern(s) in UI specs\n- r: 3 in 2 file(s)')
  })
})

describe('the check in a git repository', () => {
  const script = path.join(path.dirname(fileURLToPath(import.meta.url)), 'check-e2e-flake.mjs')
  const WAIT = '  await page.waitForTimeout(500)\n'
  const spec = (name, body) => `test('${name}', async ({ page }) => {\n  await page.goto('/${name}')\n${body}})\n`
  let repo

  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
  const write = (name, source) => fs.writeFileSync(path.join(repo, 'apps/core-web/e2e', name), source)
  const remove = (name) => fs.rmSync(path.join(repo, 'apps/core-web/e2e', name))
  const run = (args = ['--base', 'main']) => {
    git('add', '-A')
    git('commit', '-q', '--allow-empty', '-m', 'change')
    const env = { ...process.env, GUARDRAIL_REPO_ROOT: repo, E2E_FLAKE_BLOCKING: 'true', GITHUB_ACTIONS: 'true', GITHUB_STEP_SUMMARY: '' }
    const { status, stdout, stderr } = spawnSync(process.execPath, [script, ...args], { env, encoding: 'utf8' })
    return { status, output: stdout + stderr }
  }

  before(() => {
    repo = fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-flake-'))
    fs.mkdirSync(path.join(repo, 'apps/core-web/e2e'), { recursive: true })
    git('init', '-q')
    write('old.spec.ts', spec('one', WAIT) + spec('two', WAIT))
    git('add', '-A')
    git('commit', '-q', '-m', 'base')
    git('update-ref', 'refs/remotes/origin/main', 'HEAD')
  })
  beforeEach(() => git('reset', '-q', '--hard', 'origin/main'))
  after(() => fs.rmSync(repo, { recursive: true, force: true }))

  it('fails on an added finding, in an old and in a new spec', () => {
    write('old.spec.ts', spec('one', WAIT + WAIT) + spec('two', WAIT))
    assert.equal(run().status, 1)
    git('reset', '-q', '--hard', 'origin/main')
    write('new.spec.ts', spec('three', WAIT))
    const { status, output } = run()
    assert.equal(status, 1)
    assert.match(output, /::error file=apps\/core-web\/e2e\/new\.spec\.ts,line=3/)
    assert.match(output, /::notice title=New browser tests::This PR adds 1 new Playwright spec file\(s\) and 1 browser test\(s\)/)
  })

  it('accepts a renamed and a split spec without a notice about new tests in the first case', () => {
    git('mv', 'apps/core-web/e2e/old.spec.ts', 'apps/core-web/e2e/renamed.spec.ts')
    const renamed = run()
    assert.equal(renamed.status, 0, renamed.output)
    assert.doesNotMatch(renamed.output, /::notice/)
    git('reset', '-q', '--hard', 'origin/main')
    remove('old.spec.ts')
    write('one.spec.ts', spec('one', WAIT))
    write('two.spec.ts', spec('two', WAIT))
    const split = run()
    assert.equal(split.status, 0, split.output)
  })

  it('accepts a finding that is only wrapped differently', () => {
    write('old.spec.ts', spec('one', '  await page.waitForTimeout(\n    500\n  )\n') + spec('two', WAIT))
    const { status, output } = run()
    assert.equal(status, 0, output)
  })

  it('checks specs with other extensions', () => {
    for (const name of ['new.spec.tsx', 'new.spec.mts', 'new.spec.js']) write(name, spec('three', WAIT))
    const { status, output } = run()
    assert.equal(status, 1)
    assert.equal(output.match(/::error file=/g)?.length, 3, output)
  })

  it('lets a change repair or delete a spec that was broken at the merge base, but not break one', () => {
    const base = git('rev-parse', 'HEAD').trim()
    try {
      write('broken.spec.ts', "test('broken', async ( => {\n")
      const breaking = run()
      assert.equal(breaking.status, 2, breaking.output)
      git('update-ref', 'refs/remotes/origin/main', 'HEAD')
      write('broken.spec.ts', spec('broken', ''))
      const repaired = run()
      assert.equal(repaired.status, 0, repaired.output)
      assert.match(repaired.output, /::warning::apps\/core-web\/e2e\/broken\.spec\.ts could not be parsed at the merge base/)
      git('reset', '-q', '--hard', 'origin/main')
      remove('broken.spec.ts')
      const deleted = run()
      assert.equal(deleted.status, 0, deleted.output)
    } finally {
      git('update-ref', 'refs/remotes/origin/main', base)
    }
  })

  it('fails when a split adds a finding', () => {
    write('old.spec.ts', spec('one', WAIT))
    write('two.spec.ts', spec('two', WAIT + WAIT))
    assert.equal(run().status, 1)
  })

  it('without --base prints the totals and passes', () => {
    const { status, output } = run([])
    assert.equal(status, 0, output)
    assert.match(output, /2 known flaky test pattern\(s\)[^]*playwright\/no-wait-for-timeout: 2 in 1 file\(s\)/)
  })
})
