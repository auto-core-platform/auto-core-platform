import { writeFileSync } from 'node:fs'
import path from 'node:path'

/**
 * Writes one entry per test with its failures out of its runs and its unmocked /api requests (request -> number of runs, see
 * unmocked-api.ts), for the burn-in summary. Playwright's JSON reporter would do,
 * but it embeds every screenshot the specs attach, ten times over.
 */
export default class BurnInReporter {
  constructor({ outputFile }) {
    this.outputFile = outputFile
    this.errors = []
  }

  onBegin(_config, suite) {
    this.suite = suite
  }

  onError(error) {
    this.errors.push(error.message ?? String(error.value))
  }

  onEnd() {
    const tests = new Map()
    for (const test of this.suite?.allTests() ?? []) this.addRun(tests, test)
    writeFileSync(this.outputFile, JSON.stringify({ errors: this.errors, tests: [...tests.values()] }))
  }

  addRun(tests, test) {
    // test.skip() expects 'skipped'. The time limit also marks tests as skipped, but those were meant to run.
    if (test.expectedStatus === 'skipped') return
    const result = test.results[0]
    // Playwright gives the file relative to e2e/; the summary compares it with the planned specs.
    const [, project, fileTitle, ...titles] = test.titlePath()
    const file = `e2e/${fileTitle}`
    const key = JSON.stringify([project, file, titles])
    const entry = tests.get(key) ?? { project, file, title: titles.join(' › '), planned: 0, runs: 0, failures: 0, error: null, unmocked: {} }
    tests.set(key, entry)
    entry.planned += 1
    // Interrupted runs count as not run.
    if (!result || ['interrupted', 'skipped'].includes(result.status)) return
    entry.runs += 1
    for (const { type, description } of result.annotations ?? []) {
      if (type === 'unmocked-api') entry.unmocked[description] = (entry.unmocked[description] ?? 0) + 1
    }
    if (result.status === test.expectedStatus) return
    entry.failures += 1
    entry.error ??= describeError(result.error)
  }
}

/** The first line of the message, with the place in the spec in front: `foo.spec.ts:12: Error: ...`. */
function describeError(error) {
  const place = error?.location ? `${path.basename(error.location.file)}:${error.location.line}: ` : ''
  return `${place}${(error?.message ?? error?.value ?? 'unknown error').split('\n')[0]}`
}
