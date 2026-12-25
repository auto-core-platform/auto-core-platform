import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { fileURLToPath } from 'node:url'

// Not named *.test.mjs: Playwright would load this file during the full-stack run, and the harness started here would
// stop the servers of that run.
const harnessPath = fileURLToPath(new URL('./run-harness.mjs', import.meta.url))

// Stands in for npm: logs the start of a step, then hangs, succeeds or fails as the test asks. A stopped step logs
// that too. The test does not look for the process: in a container without an init a dead one stays visible.
const FAKE_NPM = `#!/bin/sh
case "$*" in
  *typst*) exit 0 ;;
  *migrate*) step=migrate ;;
  *seed*) step=seed ;;
  *) step=build ;;
esac
trap 'echo "$step stopped" >> "$FAKE_NPM_LOG"; exit 143' TERM
echo "$step" >> "$FAKE_NPM_LOG"
case "$step" in
  "$FAKE_NPM_HANGING_STEP") sleep 60 & wait ;;
  "$FAKE_NPM_FAILING_STEP")
    # Fail only once the other step runs, so the test sees both at the same time.
    until grep -q "$FAKE_NPM_HANGING_STEP" "$FAKE_NPM_LOG"; do sleep 0.05; done
    exit 7 ;;
esac
`

/** The harness does not wait for the step it stops, so give the step a moment to write its last line. */
async function readLogUntil(logPath, lastLine) {
  let lines = []
  for (let attempt = 0; attempt < 100 && !lines.includes(lastLine); attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 50))
    lines = readFileSync(logPath, 'utf8').trim().split('\n')
  }
  return lines.sort()
}

async function runHarness(t, { failingStep, hangingStep }) {
  const directory = mkdtempSync(join(tmpdir(), 'run-harness-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const npmPath = join(directory, 'npm')
  const logPath = join(directory, 'steps.log')
  writeFileSync(npmPath, FAKE_NPM)
  chmodSync(npmPath, 0o755)

  const harness = spawn(process.execPath, [harnessPath], {
    env: {
      ...process.env,
      PATH: `${directory}${delimiter}${process.env.PATH}`,
      FAKE_NPM_LOG: logPath,
      FAKE_NPM_FAILING_STEP: failingStep,
      FAKE_NPM_HANGING_STEP: hangingStep,
      // Not the default ports: the harness stops whatever listens on its ports.
      E2E_FULLSTACK_API_PORT: '39871',
      E2E_FULLSTACK_WEB_PORT: '39872',
    },
    stdio: ['ignore', 'ignore', 'pipe'],
  })
  let stderr = ''
  harness.stderr.setEncoding('utf8').on('data', (chunk) => {
    stderr += chunk
  })
  const exitCode = await new Promise((resolve) => harness.once('exit', resolve))
  return { exitCode, stderr, log: await readLogUntil(logPath, `${hangingStep} stopped`) }
}

test('a failed API build stops the migration that runs next to it and never seeds', async (t) => {
  const { exitCode, stderr, log } = await runHarness(t, { failingStep: 'build', hangingStep: 'migrate' })

  assert.equal(exitCode, 1)
  assert.match(stderr, /npm run build --workspace=core-api failed \(exit code 7\)/)
  assert.deepEqual(log, ['build', 'migrate', 'migrate stopped'])
})

test('a failed seed stops the API build that is still running', async (t) => {
  const { exitCode, stderr, log } = await runHarness(t, { failingStep: 'seed', hangingStep: 'build' })

  assert.equal(exitCode, 1)
  assert.match(stderr, /e2e-fullstack:seed:ci --workspace=core-api failed \(exit code 7\)/)
  assert.deepEqual(log, ['build', 'build stopped', 'migrate', 'seed'])
})
