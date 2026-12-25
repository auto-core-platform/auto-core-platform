/**
 * Would the UI burn-in block this pull request? Report-only: nothing fails because of the answer, see apps/core-web/e2e/README.md.
 *
 * A test blocks when it failed in at least BLOCK_LIMIT of its ten runs, and the same test does not do that on the base commit
 * too. No I/O in here: run-burn-in.mjs and burn-in-compare.mjs read the results and write the answer.
 */
export const BLOCK_LIMIT = 5
/** repeatEach in playwright.burn-in.config.ts. A test with fewer runs hit the time limit and never blocks. */
export const FULL_RUNS = 10

/** The limit of a manual run. Undefined means BLOCK_LIMIT; 0 compares every test. */
export function readLimit(env) {
  if (!env.BURN_IN_LIMIT) return undefined
  const limit = /^\d+$/.test(env.BURN_IN_LIMIT) ? Number(env.BURN_IN_LIMIT) : NaN
  if (!(limit <= FULL_RUNS)) throw new Error(`The limit must be a whole number from 0 to ${FULL_RUNS}, not "${env.BURN_IN_LIMIT}"`)
  return limit
}

export const testKey = ({ project, file, title }) => JSON.stringify([project, file, title])

const isFinished = (test) => test.runs >= FULL_RUNS

/** The tests that need the comparison with the base commit. */
export function findCandidates(tests, limit = BLOCK_LIMIT) {
  return tests.filter((test) => isFinished(test) && test.failures >= limit)
}

/** `new`, `introduced` (both block), `inherited` or `unknown` (the comparison gave no answer). */
function compareWithBase(candidate, base, limit) {
  if (!base) return { verdict: 'unknown', base: null }
  const key = testKey(candidate)
  if (!base.listed.some((test) => testKey(test) === key)) return { verdict: 'new', base: null }
  const before = base.tests.find((test) => testKey(test) === key)
  if (!before) return { verdict: 'unknown', base: null }
  const counts = { failures: before.failures, runs: before.runs }
  if (!isFinished(before)) return { verdict: 'unknown', base: counts }
  return { verdict: before.failures >= limit ? 'inherited' : 'introduced', base: counts }
}

/**
 * `tests` are the results of the pull request. `base` is null when the comparison broke; otherwise `listed` names the tests
 * that exist on the base commit and `tests` holds their results.
 */
export function decideBurnIn({ tests, base = null, limit = BLOCK_LIMIT }) {
  const candidates = new Set(findCandidates(tests, limit))
  const decided = tests
    .filter((test) => candidates.has(test) || test.failures > 0)
    .map((test) => {
      const { project, file, title, failures, runs, error } = test
      const answer = candidates.has(test)
        ? compareWithBase(test, base, limit)
        : { verdict: isFinished(test) ? 'rare' : 'unfinished', base: null }
      return { project, file, title, failures, runs, error, ...answer }
    })
  return { wouldBlock: decided.some(isBlocking), limit, tests: decided }
}

const isBlocking = ({ verdict }) => verdict === 'new' || verdict === 'introduced'

const REASONS = {
  new: '**would block**: new test',
  introduced: '**would block**: fails only with this change',
  inherited: 'warning: fails on the base commit too',
  unknown: 'warning: no complete comparison with the base commit',
  rare: 'warning: below the limit',
  unfinished: 'warning: did not finish its ten runs',
}

/** Text for a cell of a Markdown table. A line break would end the row. */
export const cell = (text) => text.replaceAll(/[\r\n]+/g, ' ').replaceAll('|', '\\|').replaceAll('<', '&lt;')

function headline({ wouldBlock, tests }) {
  if (!wouldBlock) return 'UI burn-in comparison: would not block'
  return `UI burn-in comparison: would block because of ${tests.filter(isBlocking).length} tests`
}

/** Markdown for the job summary. */
export function toDecisionSummary(decision) {
  const rows = decision.tests.map((test) => {
    const base = test.base ? `${test.base.failures}/${test.base.runs}` : '–'
    return `| ${cell(`${test.file} › ${test.title}`)} (${test.project}) | ${test.failures}/${test.runs} | ${base} | ${REASONS[test.verdict]} |`
  })
  return [
    `### ${headline(decision)} (report only)`,
    `Limit: ${decision.limit} of ${FULL_RUNS} runs failed here, and fewer on the base commit. The pull request is not blocked, see "Make the burn-in blocking too" in \`apps/core-web/e2e/README.md\`.`,
    decision.problem && `**The comparison broke:** ${cell(decision.problem)}`,
    rows.length > 0 && ['| Test | Failed here | Failed on base | Result |', '|---|---|---|---|', ...rows].join('\n'),
  ]
    .filter(Boolean)
    .join('\n\n')
}
