import { describe, expect, it } from 'vitest'
import { describeTest } from './vitest-flaky-reporter.ts'

const test = (state: string, { flaky = false, project = 'web', message = 'first line\nsecond line' } = {}) => ({
  fullName: 'Page > saves',
  project: { name: project },
  module: { relativeModuleId: 'src/a.test.tsx' },
  result: () => ({ state, errors: [{ message }] }),
  diagnostic: () => ({ flaky }),
})

describe('vitest flaky reporter', () => {
  it('WHEN a test passes only on the retry THEN the log names it as flaky with the first error', () => {
    expect(describeTest(test('passed', { flaky: true }))).toBe(
      'vitest-flaky-report: {"file":"src/a.test.tsx","title":"Page > saves","outcome":"flaky","error":"first line"}',
    )
  })

  it('WHEN a test fails for good THEN it is listed as failed', () => {
    expect(describeTest(test('failed'))).toContain('"outcome":"failed"')
  })

  it('WHEN a test passes at once or belongs to another project THEN nothing is written', () => {
    expect(describeTest(test('passed'))).toBeNull()
    expect(describeTest(test('failed', { project: 'scripts' }))).toBeNull()
  })
})
