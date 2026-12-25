// @vitest-environment node
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

type Step = { name: string; id?: string; if?: string; run?: string; 'continue-on-error'?: boolean; 'timeout-minutes'?: number; env?: Record<string, string>; with?: Record<string, unknown> }
type Job = { name: string; if?: string; needs?: string[]; outputs?: Record<string, string>; steps: Step[]; 'timeout-minutes'?: number; 'continue-on-error'?: boolean; strategy?: { matrix: Record<string, string> } }
type Workflow = { on: Record<string, { paths?: string[] } | null>; permissions: Record<string, string>; jobs: Record<string, Job> }

// js-yaml ships no types.
const { load } = createRequire(import.meta.url)('js-yaml') as { load: (text: string) => unknown }

const workflowsDir = resolve(import.meta.dirname, '../../../.github/workflows')
const read = (file: string) => load(readFileSync(resolve(workflowsDir, file), 'utf8')) as Workflow

describe('.github/workflows/ui-burn-in.yaml', () => {
  const workflow = read('ui-burn-in.yaml')
  const burnIn = workflow.jobs['burn-in']
  const part = workflow.jobs['burn-in-part']

  it('names every job "(advisory)", because the orchestrator treats other failed checks as red CI', () => {
    for (const job of Object.values(workflow.jobs)) expect(job.name).toMatch(/ \(advisory\)$/)
  })

  it('runs only for changed UI specs and never in the merge queue or on main', () => {
    expect(Object.keys(workflow.on).sort()).toEqual(['pull_request', 'workflow_dispatch'])
    expect(workflow.on.pull_request?.paths).toContain('apps/core-web/e2e/**/*.spec.ts')
    expect(part.if).toBe("needs.plan.outputs.specs != ''")
    expect(burnIn.if).toBe("${{ !cancelled() && needs.plan.outputs.specs != '' }}")
  })

  it('lets only the test run and its summary fail without failing the job', () => {
    const tolerant = (job: Job) => job.steps.filter((step) => step['continue-on-error']).map((step) => step.name)
    expect(tolerant(part)).toEqual(['Run the changed UI specs'])
    expect(tolerant(burnIn)).toEqual(['Download the results of all parts', 'Add up the ten runs of every test'])
    expect(part['continue-on-error']).toBeUndefined()
    expect(burnIn['continue-on-error']).toBeUndefined()
  })

  it('gives the parts the runs of the plan, and the summary the same plan', () => {
    const envOf = (job: Job, name: string) => job.steps.map((step) => step.env?.[name]).find(Boolean)
    expect(part.strategy?.matrix).toEqual({ part: '${{ fromJSON(needs.plan.outputs.parts) }}' })
    expect(envOf(part, 'BURN_IN_PART')).toBe('${{ toJSON(matrix.part) }}')
    expect(envOf(burnIn, 'BURN_IN_PARTS')).toBe('${{ needs.plan.outputs.parts }}')
  })

  it('downloads the results of one part and of several into the same folder', () => {
    const upload = part.steps.find((step) => step.name === 'Upload the results of this part')
    const download = burnIn.steps.find((step) => step.name === 'Download the results of all parts')
    expect(upload?.with?.path).toBe('apps/core-web/burn-in-results-${{ matrix.part.number }}.json')
    // Without merge-multiple a single artifact lands in another folder than several do.
    expect(download?.with).toEqual({ pattern: 'ui-burn-in-results-*', 'merge-multiple': true, path: 'apps/core-web/burn-in-parts' })
  })

  it('compares with the base commit only when a test reached the limit, in a job of its own that stays green', () => {
    const { compare } = workflow.jobs
    expect(compare.if).toBe("${{ !cancelled() && needs.burn-in.outputs.compare == 'true' }}")
    expect(burnIn.outputs?.compare).toBe('${{ steps.burn-in.outputs.compare }}')
    expect(compare['timeout-minutes']).toBeLessThanOrEqual(12)
    const commands = compare.steps.filter((step) => step.run && step.id !== 'base')
    expect(commands.filter((step) => !step['continue-on-error']).map((step) => step.run)).toEqual([
      'node ../../head/apps/core-web/scripts/burn-in-compare.mjs decide',
    ])
    expect(commands.at(-1)?.if).toBe('${{ !cancelled() }}')
  })

  it('rejects unknown spec names only in manual runs, and checks the limit before anything runs', () => {
    const planStep = workflow.jobs.plan.steps.find((step) => step.id === 'plan')
    expect(planStep?.env?.BURN_IN_REJECT_UNKNOWN).toBe("${{ github.event_name == 'workflow_dispatch' }}")
    expect(planStep?.env?.BURN_IN_LIMIT).toBe('${{ inputs.limit }}')
  })

  it('has a time limit and read-only permissions', () => {
    expect(part['timeout-minutes']).toBeLessThanOrEqual(10)
    expect(burnIn['timeout-minutes']).toBeLessThanOrEqual(5)
    expect(workflow.permissions).toEqual({ contents: 'read' })
  })
})

it('build.yaml fails a pull request that adds flaky test patterns', () => {
  const step = read('build.yaml').jobs['frontend-static'].steps.find((candidate) => candidate.env?.E2E_FLAKE_BLOCKING !== undefined)
  expect(step?.env?.E2E_FLAKE_BLOCKING).toBe('true')
  expect(step?.['continue-on-error']).toBeUndefined()
  // Only there: a finding must not throw a pull request out of the merge queue.
  expect(step?.if).toContain("github.event_name == 'pull_request'")
  expect(step?.['timeout-minutes']).toBeLessThanOrEqual(3)
})
