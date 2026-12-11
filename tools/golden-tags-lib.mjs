/**
 * Golden-path guard for the Playwright UI suite (PR-CI vs. nightly split).
 *
 * Pull requests run only the tests tagged @golden-* or @smoke (plus the spec files the PR changes);
 * the full suite runs in the merge queue, on main and nightly. This guard keeps the PR selection
 * from shrinking unnoticed: every golden path keeps at least its baseline count, every @golden-*
 * tag is a known path, and every UI smoke Playwright project still runs at least one PR test.
 */

/** Tests carrying one of these tags (or @smoke) run on every pull request. */
export const GOLDEN_TAGS = [
  '@golden-auth',
  '@golden-workshop',
  '@golden-invoice',
  '@golden-stock',
  '@golden-vehicle',
]

export const SMOKE_TAG = '@smoke'

/** The --grep the PR run passes to Playwright. Tags are matched like title text. */
export const PR_GREP = '@golden-|@smoke'

/**
 * Flattens a `playwright test --list --reporter=json` report into one entry per (project, test).
 * Playwright reports tags without the leading "@"; they are normalized to "@tag" here. `titlePath` holds the
 * describe titles and the test title (the file suite's title, the file name, is left out).
 *
 * @param {any} report
 * @returns {{ project: string, file: string, line: number, title: string, titlePath: string[], tags: string[] }[]}
 */
export function listTaggedTests(report) {
  const entries = []
  function visit(suite, describeTitles) {
    for (const spec of suite.specs ?? []) {
      const tags = (spec.tags ?? []).map((tag) => (tag.startsWith('@') ? tag : `@${tag}`))
      const titlePath = [...describeTitles, spec.title]
      for (const test of spec.tests ?? []) {
        entries.push({ project: test.projectName, file: spec.file, line: spec.line, title: spec.title, titlePath, tags })
      }
    }
    for (const child of suite.suites ?? []) visit(child, [...describeTitles, child.title])
  }
  // Top-level suites are the files.
  for (const fileSuite of report.suites ?? []) visit(fileSuite, [])
  return entries
}

/** True when a test belongs to the pull-request selection. */
export function isPrSelected(entry) {
  return entry.tags.includes(SMOKE_TAG) || entry.tags.some((tag) => GOLDEN_TAGS.includes(tag))
}

const KNOWN_TAGS = [...GOLDEN_TAGS, SMOKE_TAG]

function isGuardedTagFamily(tag) {
  return /^@(golden|smoke)/i.test(tag)
}

/** Counts each known tag per (project, test) and reports misspelled tags of the @golden and @smoke families. */
function countTags(entries, errors) {
  const counts = Object.fromEntries(KNOWN_TAGS.map((tag) => [tag, 0]))
  for (const entry of entries) {
    for (const tag of entry.tags) {
      if (tag in counts) counts[tag] += 1
      else if (isGuardedTagFamily(tag)) {
        errors.push(`${entry.file}:${entry.line} uses unknown tag ${tag}. Use one of ${KNOWN_TAGS.join(', ')}.`)
      }
    }
  }
  return counts
}

function checkMinimums(counts, minimums, errors, notes) {
  for (const [tag, minimum] of Object.entries(minimums)) {
    const actual = counts[tag] ?? 0
    if (actual < minimum) {
      errors.push(
        `${tag}: ${actual} tests, baseline minimum is ${minimum}. A golden-path test lost its tag or was removed; ` +
          'tag a replacement that covers the same flow, or lower the minimum in tools/golden-tags-baseline.json with a reason in the PR.',
      )
    } else if (actual > minimum) {
      notes.push(`${tag}: ${actual} tests (baseline ${minimum}); raise the minimum in tools/golden-tags-baseline.json to lock it in.`)
    }
  }
  for (const tag of KNOWN_TAGS.filter((known) => !(known in minimums))) {
    errors.push(`${tag} has no minimum in tools/golden-tags-baseline.json.`)
  }
}

function checkProjectCoverage(selected, projects, errors) {
  for (const project of projects.filter((name) => !selected.some((entry) => entry.project === name))) {
    errors.push(`Playwright project ${project} has no @golden-*/@smoke test, so pull requests would never run it.`)
  }
}

/**
 * @param {ReturnType<typeof listTaggedTests>} entries
 * @param {{ minimums: Record<string, number> }} baseline
 * @param {readonly string[]} projects  Playwright projects of the UI smoke run.
 */
export function checkGoldenTags(entries, baseline, projects) {
  const errors = []
  const notes = []
  const counts = countTags(entries, errors)
  checkMinimums(counts, baseline.minimums, errors, notes)
  const selected = entries.filter(isPrSelected)
  checkProjectCoverage(selected, projects, errors)
  return { errors, notes, counts, selectedCount: selected.length }
}
