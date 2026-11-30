import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  CLOSED_FIXTURE_ALLOWLIST,
  SKILL_DOC,
  analyzeFiles,
  compareWithBaseline,
  formatFindings,
  loadBaseline,
  scanSource,
  toBaselineJson,
} from './e2e-date-literals-lib.mjs'

const REPO_ROOT = path.resolve(import.meta.dirname, '..')
const CHECK = 'tools/check-e2e-date-literals.mjs'
const BASELINE = 'tools/e2e-date-literals-baseline.json'

const DERIVED_DATE_SPEC = `it('credits the issued invoice', async () => {
  const invoice = await issueInvoice();
  const creditDate = new Date(invoice.date).toISOString().slice(0, 10);
  await request.post('/credit-notes').send({ date: creditDate });
});
`

const HARD_CODED_SPEC = `it('credits the issued invoice', async () => {
  const invoice = await issueInvoice();
  await request.post('/credit-notes').send({ date: '2026-11-14' });
});
`

const FIXTURE_CLOCK_SPEC = `const fixtureInvoiceDate = new Date('2026-09-21T12:00:00.000Z');
it('credits the closed period', async () => {
  await prisma.invoice.update({ where: { id }, data: { date: fixtureInvoiceDate } });
  await request.post('/credit-notes').send({ date: '2026-09-21' });
});
`

const FAKE_TIMER_SPEC = `beforeEach(() => {
  jest.useFakeTimers({ now: new Date('2026-10-16T10:00:00.000Z') });
});
it('flags the overdue invoice', async () => {
  await request.post('/invoices').send({ dueDate: '2026-10-20' });
});
`

const DATE_IN_SQL_TEMPLATE_SPEC =
  "it('selects the closed day', async () => {\n  await prisma.$queryRaw`SELECT id FROM invoices WHERE date = '2026-05-05'`;\n});\n"

const COMMENT_ONLY_SPEC = `// regression for the credit note that broke CI on 2026-11-15
it('derives the day', async () => {
  const date = new Date(invoice.date).toISOString().slice(0, 10);
  expect(date).toBe(today);
});
`

/** Two date-only literals and one inside an ISO datetime. */
const THREE_DATES_SPEC = `it('dates the export window', async () => {
  await request.post('/export').send({ from: '2026-01-01', to: '2026-12-31T00:00:00.000Z' });
  await prisma.fiscalLock.create({ data: { lock_date: new Date('2026-12-31') } });
});
`

/** Fake timers without a pinned time do not freeze the calendar. */
const UNPINNED_TIMER_SPEC = `beforeEach(() => {
  jest.useFakeTimers();
});
it('flags the overdue invoice', async () => {
  await request.post('/invoices').send({ dueDate: '2026-10-20' });
});
`

/** Writes specs into a throw-away repo-shaped tree and returns the guard's findings for it. */
function findingsFromFixtures(files, baseline = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-date-literals-'))
  try {
    writeSpecs(root, files)
    const baselinePath = path.join(root, 'baseline.json')
    const entries = Object.entries(baseline).map(([file, count]) => [specPath(file), count])
    fs.writeFileSync(baselinePath, JSON.stringify({ files: Object.fromEntries(entries) }, null, 2))
    return compareWithBaseline(analyzeFiles(root), loadBaseline(baselinePath))
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
}

function writeSpecs(root, files) {
  const dir = path.join(root, 'apps/core-api/test')
  fs.mkdirSync(dir, { recursive: true })
  for (const [name, content] of Object.entries(files)) {
    const target = path.join(dir, name)
    fs.mkdirSync(path.dirname(target), { recursive: true })
    fs.writeFileSync(target, content)
  }
}

const specPath = (file) => `apps/core-api/test/${file}`

/** The CLI refuses baseline writes when CI=true, so the regeneration cases clear it. */
const LOCAL_ENV = { ...process.env }
delete LOCAL_ENV.CI

describe('e2e hard-coded date guard', () => {
  it('counts a bare ISO date literal with its line', () => {
    assert.deepEqual(scanSource(HARD_CODED_SPEC), [{ line: 3, literal: '2026-11-14' }])
  })

  it('counts dates inside ISO datetimes and tagged templates, not comments', () => {
    assert.equal(scanSource(THREE_DATES_SPEC).length, 3)
    assert.deepEqual(scanSource(DATE_IN_SQL_TEMPLATE_SPEC), [{ line: 2, literal: '2026-05-05' }])
    assert.deepEqual(scanSource(COMMENT_ONLY_SPEC), [])
  })

  it('WHEN a new spec file contains a hard-coded ISO date and no fixture clock THEN the check fails', () => {
    const findings = findingsFromFixtures({ 'new-flow.e2e-spec.ts': HARD_CODED_SPEC })
    assert.equal(findings.length, 1)
    assert.equal(findings[0].type, 'new-file')
    assert.equal(findings[0].file, specPath('new-flow.e2e-spec.ts'))
    assert.equal(findings[0].count, 1)
  })

  it('names file, line and literal and points to the testing skill', () => {
    const message = formatFindings(findingsFromFixtures({ 'new-flow.e2e-spec.ts': HARD_CODED_SPEC }))
    assert.match(message, /new-flow\.e2e-spec\.ts:3/)
    assert.match(message, /'2026-11-14'/)
    assert.match(message, new RegExp(SKILL_DOC.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
  })

  it('scans nested spec files under apps/core-api/test', () => {
    const findings = findingsFromFixtures({ 'nested/deep-flow.e2e-spec.ts': HARD_CODED_SPEC })
    assert.deepEqual(
      findings.map((finding) => finding.file),
      ['apps/core-api/test/nested/deep-flow.e2e-spec.ts'],
    )
  })

  it('WHEN a baselined spec gains one more date literal THEN the check fails', () => {
    const findings = findingsFromFixtures(
      { 'window.e2e-spec.ts': THREE_DATES_SPEC },
      { 'window.e2e-spec.ts': 2 },
    )
    assert.deepEqual(
      findings.map((finding) => [finding.type, finding.count, finding.limit]),
      [['over-baseline', 3, 2]],
    )
    assert.match(formatFindings(findings), /may only shrink/)
  })

  it('WHEN a baselined file drops below its baseline THEN the check fails until the baseline is lowered', () => {
    const findings = findingsFromFixtures(
      { 'window.e2e-spec.ts': HARD_CODED_SPEC },
      { 'window.e2e-spec.ts': 4 },
    )
    assert.deepEqual(
      findings.map((finding) => [finding.type, finding.count, finding.limit]),
      [['under-baseline', 1, 4]],
    )
    assert.match(formatFindings(findings), new RegExp(BASELINE.replace(/\//g, '\\/')))

    const lowered = findingsFromFixtures(
      { 'window.e2e-spec.ts': HARD_CODED_SPEC },
      { 'window.e2e-spec.ts': 1 },
    )
    assert.deepEqual(lowered, [])
  })

  it('WHEN a spec derives the date from a created record THEN the check passes', () => {
    assert.deepEqual(findingsFromFixtures({ 'derived.e2e-spec.ts': DERIVED_DATE_SPEC }), [])
  })

  it('WHEN a spec pins the clock for the whole scenario THEN the check passes', () => {
    assert.deepEqual(findingsFromFixtures({ 'fixture-clock.e2e-spec.ts': FIXTURE_CLOCK_SPEC }), [])
    assert.deepEqual(findingsFromFixtures({ 'frozen-clock.e2e-spec.ts': FAKE_TIMER_SPEC }), [])
  })

  it('does not treat a bare useFakeTimers() without a pinned now as a fixture clock', () => {
    const findings = findingsFromFixtures({ 'unpinned.e2e-spec.ts': UNPINNED_TIMER_SPEC })
    assert.deepEqual(findings.map((finding) => finding.type), ['new-file'])
  })

  it('WHEN a spec is on the closed-fixture allowlist THEN the check passes', () => {
    const allowlisted = CLOSED_FIXTURE_ALLOWLIST[0].split('/').pop()
    assert.ok(allowlisted, 'the guard needs a closed-fixture allowlist')
    assert.deepEqual(findingsFromFixtures({ [allowlisted]: THREE_DATES_SPEC }), [])
  })

  it('keeps the closed-fixture allowlist small, explicit and real', () => {
    assert.ok(CLOSED_FIXTURE_ALLOWLIST.length <= 5)
    for (const file of CLOSED_FIXTURE_ALLOWLIST) {
      assert.ok(fs.existsSync(path.join(REPO_ROOT, file)), `${file} does not exist`)
      assert.match(file, /^apps\/core-api\/test\/.+\.e2e-spec\.ts$/)
    }
  })

  it('writes every counted, non-exempt file into the baseline and nothing else', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-date-baseline-'))
    try {
      writeSpecs(root, {
        'window.e2e-spec.ts': THREE_DATES_SPEC,
        'fixture-clock.e2e-spec.ts': FIXTURE_CLOCK_SPEC,
        'derived.e2e-spec.ts': DERIVED_DATE_SPEC,
        [CLOSED_FIXTURE_ALLOWLIST[0].split('/').pop()]: HARD_CODED_SPEC,
      })
      const baseline = JSON.parse(toBaselineJson(analyzeFiles(root))).files
      assert.deepEqual(Object.entries(baseline), [[specPath('window.e2e-spec.ts'), 3]])
    } finally {
      fs.rmSync(root, { recursive: true, force: true })
    }
  })

  it('WHEN the check runs on main with the committed baseline THEN it reports zero findings', () => {
    execFileSync(process.execPath, [CHECK], { cwd: REPO_ROOT, stdio: 'pipe' })
  })

  it('exits 1 on a fresh offender and 0 once it is baselined', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-date-cli-'))
    try {
      writeSpecs(root, { 'window.e2e-spec.ts': THREE_DATES_SPEC })
      const baseline = path.join(root, 'baseline.json')
      fs.writeFileSync(baseline, JSON.stringify({ files: {} }))
      assert.throws(
        () => execFileSync(process.execPath, [CHECK, '--root', root, '--baseline', baseline], { cwd: REPO_ROOT, stdio: 'pipe' }),
        (error) => {
          assert.match(String(error.stderr), /window\.e2e-spec\.ts/)
          return true
        },
      )
      execFileSync(process.execPath, [CHECK, '--root', root, '--baseline', baseline, '--update-baseline'], {
        cwd: REPO_ROOT,
        stdio: 'pipe',
        env: LOCAL_ENV,
      })
      assert.deepEqual(JSON.parse(fs.readFileSync(baseline, 'utf8')).files, { [specPath('window.e2e-spec.ts')]: 3 })
      execFileSync(process.execPath, [CHECK, '--root', root, '--baseline', baseline], { cwd: REPO_ROOT, stdio: 'pipe' })
    } finally {
      fs.rmSync(root, { recursive: true, force: true })
    }
  })

  it('WHEN a baselined file loses every literal THEN the check fails until the baseline is lowered', () => {
    const findings = findingsFromFixtures(
      { 'cleaned.e2e-spec.ts': DERIVED_DATE_SPEC },
      { 'cleaned.e2e-spec.ts': 2 },
    )
    assert.deepEqual(
      findings.map((finding) => [finding.type, finding.count, finding.limit]),
      [['under-baseline', 0, 2]],
    )
  })

  it('errors when the baseline file is missing instead of passing silently', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-date-nobaseline-'))
    try {
      writeSpecs(root, { 'window.e2e-spec.ts': THREE_DATES_SPEC })
      assert.throws(
        () =>
          execFileSync(
            process.execPath,
            [CHECK, '--root', root, '--baseline', path.join(root, 'absent.json')],
            { cwd: REPO_ROOT, stdio: 'pipe' },
          ),
        (error) => error.status === 2,
      )
    } finally {
      fs.rmSync(root, { recursive: true, force: true })
    }
  })

  it('refuses to rewrite the committed baseline in CI', () => {
    assert.throws(
      () =>
        execFileSync(process.execPath, [CHECK, '--update-baseline'], {
          cwd: REPO_ROOT,
          stdio: 'pipe',
          env: { ...process.env, CI: 'true' },
        }),
      (error) => error.status === 2,
    )
    assert.ok(fs.existsSync(path.join(REPO_ROOT, BASELINE)), 'the committed baseline must stay in the repo')
  })
})
