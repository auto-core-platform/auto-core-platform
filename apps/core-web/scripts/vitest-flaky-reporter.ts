import type { Reporter, TestCase, TestModule } from 'vitest/node'

/** Read by tools/flaky-report-lib.mjs from the CI job log. Keep both in step. */
const PREFIX = 'vitest-flaky-report: '
const PROJECTS = ['web', 'web-forks']
const ERROR_LENGTH = 240

type Result = Pick<TestCase, 'fullName'> & {
  project: Pick<TestCase['project'], 'name'>
  module: Pick<TestModule, 'relativeModuleId'>
  result: () => { state: string; errors?: ReadonlyArray<{ message: string }> }
  diagnostic: () => { flaky: boolean } | undefined
}

/** One line per test that failed, for good (`failed`) or only before the retry (`flaky`). Null for every other test. */
export function describeTest(test: Result): string | null {
  const { state, errors } = test.result()
  const flaky = test.diagnostic()?.flaky === true
  if (!PROJECTS.includes(test.project.name) || (state !== 'failed' && !flaky)) return null
  // Spread into characters, so that the cut never splits an emoji: GitHub rejects half of one.
  const error = [...(errors?.[0]?.message ?? '').trim().split('\n')[0]].slice(0, ERROR_LENGTH).join('')
  return PREFIX + JSON.stringify({ file: test.module.relativeModuleId, title: test.fullName, outcome: flaky ? 'flaky' : 'failed', error })
}

/** Writes the tests that a retry would hide into the log, for the daily flaky test report (.github/workflows/flaky-report.yaml). */
export const flakyReporter: Reporter = {
  onTestRunEnd(modules, _errors, reason) {
    const own = modules.filter((module) => PROJECTS.includes(module.project.name))
    if (own.length === 0) return
    for (const module of own) {
      for (const test of module.children.allTests()) {
        const line = describeTest(test)
        if (line) console.log(line)
      }
    }
    // Without this line the report takes the run for broken off, and no missing failure for a pass.
    if (reason !== 'interrupted') console.log(`${PREFIX}{"finished":true}`)
  },
}
