// @vitest-environment node
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

type Step = { name: string; id?: string; if?: string; run?: string; 'continue-on-error'?: boolean; 'timeout-minutes'?: number; env?: Record<string, string> }
type Job = { name: string; if?: string; needs?: string[]; steps: Step[]; 'timeout-minutes'?: number; 'continue-on-error'?: boolean }
type Workflow = { on: Record<string, { paths?: string[] } | null>; permissions: Record<string, string>; jobs: Record<string, Job> }

// js-yaml ships no types.
const { load } = createRequire(import.meta.url)('js-yaml') as { load: (text: string) => unknown }

const workflowsDir = resolve(import.meta.dirname, '../../../.github/workflows')
const read = (file: string) => load(readFileSync(resolve(workflowsDir, file), 'utf8')) as Workflow

describe('.github/workflows/ui-burn-in.yaml', () => {
  const workflow = read('ui-burn-in.yaml')
  const burnIn = workflow.jobs['burn-in']

  it('names every job "(advisory)", because the orchestrator treats other failed checks as red CI', () => {
    for (const job of Object.values(workflow.jobs)) expect(job.name).toMatch(/ \(advisory\)$/)
  })

  it('runs only for changed UI specs and never in the merge queue or on main', () => {
    expect(Object.keys(workflow.on).sort()).toEqual(['pull_request', 'workflow_dispatch'])
    expect(workflow.on.pull_request?.paths).toContain('apps/core-web/e2e/**/*.spec.ts')
    expect(burnIn.if).toBe("needs.plan.outputs.specs != ''")
  })

  it('lets only the test run itself fail without failing the job', () => {
    const tolerant = burnIn.steps.filter((step) => step['continue-on-error'])
    expect(tolerant.map((step) => step.id)).toEqual(['burn-in'])
    expect(burnIn['continue-on-error']).toBeUndefined()
  })

  it('rejects unknown spec names only in manual runs', () => {
    const planStep = workflow.jobs.plan.steps.find((step) => step.id === 'plan')
    expect(planStep?.env?.BURN_IN_REJECT_UNKNOWN).toBe("${{ github.event_name == 'workflow_dispatch' }}")
  })

  it('has a time limit and read-only permissions', () => {
    expect(burnIn['timeout-minutes']).toBeLessThanOrEqual(25)
    expect(workflow.permissions).toEqual({ contents: 'read' })
  })
})

it('build.yaml fails a pull request that adds flaky test patterns', () => {
  const step = read('build.yaml').jobs['frontend-unit'].steps.find((candidate) => candidate.env?.E2E_FLAKE_BLOCKING !== undefined)
  expect(step?.env?.E2E_FLAKE_BLOCKING).toBe('true')
  expect(step?.['continue-on-error']).toBeUndefined()
  // Only there: a finding must not throw a pull request out of the merge queue.
  expect(step?.if).toContain("github.event_name == 'pull_request'")
  expect(step?.['timeout-minutes']).toBeLessThanOrEqual(3)
})
