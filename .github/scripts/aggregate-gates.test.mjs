import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import yaml from 'js-yaml'

// Runs the real gate scripts from build.yaml the way GitHub does (`bash -e`). The backend gate once used an `&&` chain
// that let red unit and e2e jobs into main.
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const { jobs } = yaml.load(readFileSync(path.join(REPO_ROOT, '.github/workflows/build.yaml'), 'utf8'))

const GATES = {
  'Backend Build and Test': {
    flags: {
      NEED_BACKEND: ['BUILD', 'LINT', 'UNIT', 'E2E', 'E2E_BROWSER', 'UI_AUDIT_SEED'],
      NEED_DOCKER: ['PDF_WORKER_IMAGE'],
      NEED_EINVOICE_VALIDATOR: ['EINVOICE_VALIDATOR_IMAGE'],
    },
  },
  'Frontend Build, Lint and UI Smoke': {
    flags: { NEED_FRONTEND: ['STATIC_RESULT', 'UNIT_RESULT', 'E2E_RESULT'] },
  },
}

function gateStep(name) {
  const job = Object.values(jobs).find((candidate) => candidate.name === name)
  assert.ok(job, `job "${name}" exists`)
  assert.equal(job.steps.length, 1)
  return job.steps[0]
}

function runGate(name, env) {
  return spawnSync('bash', ['-e', '-c', gateStep(name).run], { env: { PATH: process.env.PATH, ...env }, encoding: 'utf8' }).status
}

function envFor(flags, needed) {
  const env = { CHANGES_RESULT: 'success' }
  for (const [flag, results] of Object.entries(flags)) {
    env[flag] = String(needed)
    for (const result of results) env[result] = needed ? 'success' : 'skipped'
  }
  return env
}

for (const [name, { flags }] of Object.entries(GATES)) {
  const results = Object.values(flags).flat()

  test(`${name}: covers every result the step reads`, () => {
    assert.deepEqual(Object.keys(gateStep(name).env).sort(), ['CHANGES_RESULT', ...Object.keys(flags), ...results].sort())
  })

  test(`${name}: passes when all needed jobs passed, and when none was needed`, () => {
    assert.equal(runGate(name, envFor(flags, true)), 0)
    assert.equal(runGate(name, envFor(flags, false)), 0)
  })

  for (const result of ['CHANGES_RESULT', ...results]) {
    for (const status of ['failure', 'cancelled', 'skipped']) {
      test(`${name}: fails when ${result} is ${status}`, () => {
        assert.notEqual(runGate(name, { ...envFor(flags, true), [result]: status }), 0)
      })
    }
  }

  for (const flag of Object.keys(flags)) {
    test(`${name}: fails when ${flag} is empty`, () => {
      assert.notEqual(runGate(name, { ...envFor(flags, true), [flag]: '' }), 0)
    })
  }
}

test('every job that runs for a path flag is required by one of the gates, except Terraform', () => {
  const gated = Object.values(jobs).filter((job) => job.name in GATES).flatMap((job) => job.needs)
  const flagged = Object.entries(jobs).filter(([, job]) => job.if?.startsWith('needs.changes.outputs.')).map(([id]) => id)
  assert.deepEqual(flagged.filter((id) => !gated.includes(id)), ['infrastructure'])
})

// Merge queue: a red short job stops the run, so that the gates above report at once instead of after the slowest shard.
const stopJobs = Object.entries(jobs).filter(([id]) => id.startsWith('queue-stop-'))

test('merge queue stop: one job per short required job', () => {
  const sources = ['api-contract', 'backend', 'backend-lint', 'backend-unit', 'backend-ui-audit-seed', 'pdf-worker-image', 'frontend-static', 'frontend-unit']
  assert.deepEqual(stopJobs.map(([id]) => id), sources.map((source) => `queue-stop-${source}`))
  for (const [id, job] of stopJobs) assert.deepEqual(job.needs, [id.replace('queue-stop-', '')], 'more needs would make it wait')
})

test('merge queue stop: only in the queue, only after a failure, and without code of the pull request', () => {
  for (const [id, job] of stopJobs) {
    assert.equal(job.if, "failure() && github.event_name == 'merge_group'", id)
    assert.deepEqual(job.permissions, { actions: 'write' }, id)
    assert.equal(job.steps.length, 1, id)
    assert.match(job.steps[0].run, /actions\/runs\/\$GITHUB_RUN_ID\/cancel/, id)
  }
})

test('merge queue stop: a red shard ends its siblings only in the queue', () => {
  for (const id of ['backend-lint', 'backend-unit', 'frontend-unit']) {
    assert.equal(jobs[id].strategy['fail-fast'], "${{ github.event_name == 'merge_group' }}", id)
  }
})

test('merge queue stop: the gates still run after the run was cancelled', () => {
  for (const name of Object.keys(GATES)) assert.equal(Object.values(jobs).find((job) => job.name === name).if, 'always()')
})
