import { execFileSync, spawnSync } from 'node:child_process'
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const TEST_PATTERNS = {
  backendUnit: /^apps\/core-api\/src\/.*\.spec\.ts$/,
  backendE2e: /^apps\/core-api\/test\/.*\.e2e-spec\.ts$/,
  frontendUnit: /^apps\/core-web\/src\/.*\.(test|spec)\.(ts|tsx)$/,
  frontendE2e: /^apps\/core-web\/e2e\/.*\.spec\.ts$/,
}

const HELPER_PATTERNS = [
  /^apps\/core-api\/test\/helpers\//,
  /^apps\/core-api\/test\/fixtures\//,
  /^apps\/core-api\/test\/support\//,
  /^apps\/core-api\/test\/(jest-esm|vitest)-setup\.ts$/,
  /^apps\/core-api\/src\/.*\/testing\//,
  /^apps\/core-api\/src\/.*\/__fixtures__\//,
  /^apps\/core-api\/src\/.*\.(fixture|test-helper)\.[^/]+$/,
  /^apps\/core-web\/src\/test\//,
  // In the wrong vitest pool a test fails for another reason than the bug.
  /^apps\/core-api\/vitest\.config\.ts$/,
  /^apps\/core-web\/scripts\/vitest-forks-files\.ts$/,
  /^apps\/core-web\/src\/.*\/__fixtures__\//,
  /^apps\/core-web\/src\/.*\.(fixture|test-helper)\.[^/]+$/,
  /^apps\/core-web\/e2e\/utils\//,
  /^apps\/core-web\/e2e\/fixtures\//,
]

/**
 * Jest keeps memory of every finished E2E file, and eleven files in one process ran out of heap. The JSON report is
 * only written at the end, so such a crash also loses the failures that were already found.
 */
const BACKEND_E2E_FILES_PER_PROCESS = 4

/**
 * Checks whether the PR labels include a Bug label (`bug` or `Bug`).
 *
 * @param {Array<string | { name?: string }>} labels
 * @returns {boolean}
 */
export function isBugLabeled(labels) {
  if (!Array.isArray(labels)) {
    return false
  }
  return labels.some((entry) => {
    const name = typeof entry === 'string' ? entry : entry?.name
    if (typeof name !== 'string') {
      return false
    }
    const normalized = name.trim().toLowerCase()
    return normalized === 'bug' || normalized === 'typ: bug' || normalized === 'type: bug'
  })
}

/**
 * Parses an explicit `regression-test: n/a` escape-hatch line with a reason from the PR body.
 *
 * @param {string | null | undefined} prBody
 * @returns {{ isNa: boolean, missingReason: boolean, reason: string }}
 */
export function parseRegressionTestNa(prBody) {
  if (!prBody || typeof prBody !== 'string') {
    return { isNa: false, missingReason: false, reason: '' }
  }

  for (const rawLine of prBody.split(/\r?\n/)) {
    const match = /^regression-test:\s*n\/a\b(.*)$/i.exec(rawLine.trim())
    if (!match) {
      continue
    }
    const reason = match[1].replace(/^[\s:—–-]+/, '').trim()
    if (reason.length === 0) {
      return { isNa: false, missingReason: true, reason: '' }
    }
    return { isNa: true, missingReason: false, reason }
  }

  return { isNa: false, missingReason: false, reason: '' }
}

const EXCLUDED_FIX_SCOPES_RE = /^fix\((?:ci|docs|deps|chore)\)/i
const BASE_RUN_URL_RE = /https:\/\/github\.com\/[^/\s]+\/[^/\s]+\/actions\/runs\/\d+(?:\/job\/\d+)?/i
const FAIL_OUTPUT_PATTERNS = [
  /^\s*FAIL\s+\S+/m,
  /^\s*(?:✕|×|●)\s+\S+/m,
  /^\s*not ok \d+\s+-/m,
  /\b(?:AssertionError|ERR_ASSERTION)\b/,
  /Expected:[\s\S]{0,200}Received:/,
  /\b(?:Test Suites|Tests|Test Files):\s*[1-9]\d*\s+failed\b/i,
  /^\s*[1-9]\d*\s+failed\b/m,
  /\bError:\s*expect\(/,
]

function stripHtmlComments(body) {
  let stripped = body
  let prev
  do {
    prev = stripped
    stripped = stripped.replace(/<!--[\s\S]*?-->/g, '')
  } while (stripped !== prev)
  return stripped
}

/**
 * Checks whether a PR title is a product `fix(...)` title (matching `/^fix\(/`,
 * excluding `fix(ci|docs|deps|chore)`).
 *
 * @param {string | null | undefined} title
 * @returns {boolean}
 */
export function isProductFixTitle(title) {
  if (typeof title !== 'string') {
    return false
  }
  const trimmed = title.trim()
  return /^fix\(/.test(trimmed) && !EXCLUDED_FIX_SCOPES_RE.test(trimmed)
}

/**
 * Returns true when a PR should trigger the bug-regression workflow based on labels or title.
 *
 * @param {{ labels?: Array<string | { name?: string }>, title?: string | null }} input
 * @returns {boolean}
 */
export function shouldRunRegressionCheck(input) {
  return isBugLabeled(input?.labels) || isProductFixTitle(input?.title)
}

/**
 * Checks the PR body for regression evidence: `regression-test: n/a — <reason>`,
 * a GitHub Actions base-run URL, or test failure output.
 *
 * @param {string | null | undefined} prBody
 * @returns {{ hasEvidence: boolean, kind: 'na' | 'base-run-url' | 'fail-output' | 'none', detail: string }}
 */
export function parseRegressionEvidence(prBody) {
  if (!prBody || typeof prBody !== 'string') {
    return { hasEvidence: false, kind: 'none', detail: '' }
  }

  const stripped = stripHtmlComments(prBody)
  const na = parseRegressionTestNa(stripped)
  if (na.isNa) {
    return { hasEvidence: true, kind: 'na', detail: na.reason }
  }

  const urlMatch = BASE_RUN_URL_RE.exec(stripped)
  if (urlMatch) {
    return { hasEvidence: true, kind: 'base-run-url', detail: urlMatch[0] }
  }

  for (const pattern of FAIL_OUTPUT_PATTERNS) {
    const match = pattern.exec(stripped)
    if (match) {
      return { hasEvidence: true, kind: 'fail-output', detail: match[0].trim().slice(0, 120) }
    }
  }

  return { hasEvidence: false, kind: 'none', detail: '' }
}

/**
 * Parses `git diff --name-status --diff-filter=AMR` output.
 *
 * @param {string} diffOutput
 * @returns {Array<{ status: string, path: string }>}
 */
export function parseGitNameStatus(diffOutput) {
  if (!diffOutput || !diffOutput.trim()) {
    return []
  }
  const entries = []
  for (const rawLine of diffOutput.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line) {
      continue
    }
    const parts = line.split('\t')
    const status = parts[0] ?? ''
    if (status.startsWith('R') && parts[2]) {
      entries.push({ status: 'R', path: parts[2] })
    } else if (parts[1]) {
      entries.push({ status: status[0], path: parts[1] })
    }
  }
  return entries
}

/**
 * Classifies changed files into test suites and allowed test helpers/fixtures.
 * Production source files are never included.
 *
 * @param {Array<{ status: string, path: string }>} entries
 */
export function classifyChangedFiles(entries) {
  /** @type {string[]} */
  const backendUnit = []
  /** @type {string[]} */
  const backendE2e = []
  /** @type {string[]} */
  const frontendUnit = []
  /** @type {string[]} */
  const frontendE2e = []
  /** @type {string[]} */
  const helpers = []

  for (const entry of entries) {
    const filePath = entry.path.replace(/\\/g, '/')
    if (TEST_PATTERNS.backendUnit.test(filePath)) {
      backendUnit.push(filePath)
    } else if (TEST_PATTERNS.backendE2e.test(filePath)) {
      backendE2e.push(filePath)
    } else if (TEST_PATTERNS.frontendUnit.test(filePath)) {
      frontendUnit.push(filePath)
    } else if (TEST_PATTERNS.frontendE2e.test(filePath)) {
      frontendE2e.push(filePath)
    } else if (HELPER_PATTERNS.some((pattern) => pattern.test(filePath))) {
      helpers.push(filePath)
    }
  }

  const allTests = [...backendUnit, ...backendE2e, ...frontendUnit, ...frontendE2e]
  const filesToCopy = [...new Set([...allTests, ...helpers])]

  return {
    backendUnit,
    backendE2e,
    frontendUnit,
    frontendE2e,
    helpers,
    allTests,
    filesToCopy,
  }
}

function formatAssertionName(assertion) {
  if (assertion.fullName) {
    return assertion.fullName
  }
  const joined = [...(assertion.ancestorTitles ?? []), assertion.title].filter(Boolean).join(' > ')
  return joined || 'unnamed test'
}

function parseJestOrVitestResults(suiteName, testResults) {
  const failedTests = []
  const failedSuites = []
  let passedCount = 0

  for (const fileResult of testResults) {
    const file = fileResult.name ?? 'unknown'
    const assertions = fileResult.assertionResults ?? []
    let fileHasFailure = false

    for (const assertion of assertions) {
      if (assertion.status === 'failed') {
        fileHasFailure = true
        failedTests.push({ suite: suiteName, file, name: formatAssertionName(assertion) })
      } else if (assertion.status === 'passed') {
        passedCount += 1
      }
    }

    // When `beforeAll` fails, Vitest skips the tests and only the file is failed. Jest reports these tests as failed.
    const skippedByHook = assertions.find((assertion) => assertion.status === 'skipped')
    if (fileResult.status === 'failed' && !fileHasFailure && skippedByHook) {
      failedTests.push({ suite: suiteName, file, name: formatAssertionName(skippedByHook) })
    } else if (fileResult.status === 'failed' && !fileHasFailure) {
      failedSuites.push({
        suite: suiteName,
        file,
        message: String(fileResult.message || 'Suite failed to load or compile on base').slice(0, 400),
      })
    }
  }

  return { failedTests, failedSuites, passedCount }
}

/** First line of the error when Playwright could not start the browser: then the test never ran and proves nothing. */
function browserLaunchError(testEntry) {
  const last = testEntry.results?.at(-1)
  const launchError = (last?.errors ?? []).find((error) => /^(?:Error: )?browserType\.launch\w*: /.test(error.message ?? ''))
  return launchError?.message.split('\n')[0] ?? null
}

function isPlaywrightTestFailed(testEntry) {
  if (testEntry.status === 'unexpected') {
    return true
  }
  const results = testEntry.results ?? []
  const last = results[results.length - 1]
  return last?.status === 'failed' || last?.status === 'timedOut'
}

function isPlaywrightTestPassed(testEntry) {
  const results = testEntry.results ?? []
  const last = results[results.length - 1]
  return last?.status === 'passed'
}

function collectPlaywrightSuite(suiteName, suite, parents, out) {
  const nextParents = suite.title ? [...parents, suite.title] : parents
  for (const spec of suite.specs ?? []) {
    const specTitle = [...nextParents, spec.title].filter(Boolean).join(' > ') || 'unnamed spec'
    const file = spec.file ?? suite.file ?? 'unknown'
    for (const testEntry of spec.tests ?? []) {
      const launchError = browserLaunchError(testEntry)
      if (launchError) {
        out.launchErrors.push(launchError)
      } else if (isPlaywrightTestFailed(testEntry)) {
        out.failedTests.push({ suite: suiteName, file, name: specTitle })
      } else if (isPlaywrightTestPassed(testEntry)) {
        out.passedCount += 1
      }
    }
  }
  for (const child of suite.suites ?? []) {
    collectPlaywrightSuite(suiteName, child, nextParents, out)
  }
}

/**
 * Extracts failing test names and suite errors from Jest / Vitest / Playwright JSON output.
 *
 * @param {string} suiteName
 * @param {string} rawJson
 */
export function parseRunnerJsonReport(suiteName, rawJson) {
  const data = JSON.parse(rawJson)
  if (Array.isArray(data.testResults)) {
    return parseJestOrVitestResults(suiteName, data.testResults)
  }
  if (Array.isArray(data.suites)) {
    const out = { failedTests: [], failedSuites: [], passedCount: 0, launchErrors: [] }
    for (const rootSuite of data.suites) {
      collectPlaywrightSuite(suiteName, rootSuite, [], out)
    }
    return out
  }
  return { failedTests: [], failedSuites: [], passedCount: 0 }
}

function readSingleSuiteRun(run) {
  if (!run.reportPath || !existsSync(run.reportPath)) {
    return { error: `${run.suite}: missing JSON test report (exit code ${run.exitCode})` }
  }
  try {
    const parsed = parseRunnerJsonReport(run.suite, readFileSync(run.reportPath, 'utf8'))
    const launchErrors = parsed.launchErrors ?? []
    if (launchErrors.length > 0) {
      return {
        parsed,
        error: `${run.suite}: the browser did not start for ${launchErrors.length} test(s): ${launchErrors[0]}`,
      }
    }
    const emptyFailure =
      run.exitCode !== 0 && parsed.failedTests.length === 0 && parsed.failedSuites.length === 0
    return {
      parsed,
      error: emptyFailure
        ? `${run.suite}: exited with ${run.exitCode} without any failing test or suite in report`
        : null,
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    return { error: `${run.suite}: failed to parse test report (${msg})` }
  }
}

/**
 * Evaluates all executed base-branch suites and decides whether the regression check passes.
 * The check passes ONLY when at least one test (or suite) fails on the base branch.
 *
 * @param {Array<{ suite: string, exitCode: number, reportPath: string | null }>} suiteRuns
 */
export function evaluateBaseRunResults(suiteRuns) {
  const failedTests = []
  const failedSuites = []
  const runnerErrors = []
  let totalPassed = 0

  for (const run of suiteRuns) {
    const entry = readSingleSuiteRun(run)
    if (entry.error) {
      runnerErrors.push(entry.error)
    }
    if (entry.parsed) {
      failedTests.push(...entry.parsed.failedTests)
      failedSuites.push(...entry.parsed.failedSuites)
      totalPassed += entry.parsed.passedCount
    }
  }

  if (failedTests.length > 0) {
    return { ok: true, reason: 'failed-on-base-as-expected', failedTests, failedSuites, totalPassed, runnerErrors }
  }
  if (failedSuites.length > 0) {
    return { ok: false, reason: 'suite-load-error', failedTests, failedSuites, totalPassed, runnerErrors }
  }
  if (runnerErrors.length > 0) {
    return { ok: false, reason: 'runner-error', failedTests, failedSuites, totalPassed, runnerErrors }
  }
  return { ok: false, reason: 'tests-passed-on-base', failedTests, failedSuites, totalPassed, runnerErrors }
}

function writeGithubOutput(key, value, outputFile = process.env.GITHUB_OUTPUT) {
  if (!outputFile) {
    return
  }
  appendFileSync(outputFile, `${key}=${String(value).replace(/\r?\n/g, ' ')}\n`, 'utf8')
}

function writeGithubSummary(lines, summaryFile = process.env.GITHUB_STEP_SUMMARY) {
  if (!summaryFile) {
    return
  }
  appendFileSync(summaryFile, `${lines.join('\n')}\n`, 'utf8')
}

/**
 * Runs preflight checks for a Bug-labeled or product `fix(...)` PR.
 *
 * @param {{
 *   cwd: string,
 *   baseRef: string,
 *   headSha: string,
 *   prBody: string,
 *   labels?: Array<string | { name?: string }>,
 *   title?: string | null,
 *   outputFile?: string,
 *   summaryFile?: string,
 * }} options
 */
export function runPreflight(options) {
  const { cwd, baseRef, headSha, prBody, labels, title, outputFile, summaryFile } = options

  if ((labels !== undefined || title !== undefined) && !shouldRunRegressionCheck({ labels, title })) {
    writeGithubOutput('decision', 'skip', outputFile)
    writeGithubSummary(
      ['## Bug Regression at Base', '', 'Skipped: PR is neither labeled `bug` nor a product `fix(...)` PR.'],
      summaryFile,
    )
    return { ok: true, decision: 'skip', reason: 'not-bug-or-product-fix' }
  }

  const na = parseRegressionTestNa(prBody)
  if (na.isNa) {
    writeGithubOutput('decision', 'neutral', outputFile)
    writeGithubOutput('reason', na.reason, outputFile)
    writeGithubOutput('evidence', 'na', outputFile)
    writeGithubSummary(
      ['## Bug Regression at Base — Neutral (`regression-test: n/a`)', '', `Reason: ${na.reason}`],
      summaryFile,
    )
    return { ok: true, decision: 'neutral', reason: na.reason }
  }

  const mergeBase = execFileSync('git', ['merge-base', headSha, baseRef], { cwd, encoding: 'utf8' }).trim()
  const diffOut = execFileSync(
    'git',
    ['diff', '--name-status', '--diff-filter=AMR', mergeBase, headSha],
    { cwd, encoding: 'utf8' },
  )
  const classified = classifyChangedFiles(parseGitNameStatus(diffOut))

  if (classified.allTests.length === 0) {
    const message = na.missingReason
      ? 'Bug / fix PR has `regression-test: n/a` without a reason. Add a reason (e.g. `regression-test: n/a — config-only fix`) or add a failing regression test.'
      : 'Bug / fix PR has no new or changed test files (`*.spec.ts`, `*.e2e-spec.ts`, `*.test.ts`, `*.test.tsx`) and no `regression-test: n/a — <reason>` line in the PR body.'
    writeGithubOutput('decision', 'fail', outputFile)
    writeGithubSummary(['## Bug Regression at Base — Failed', '', message], summaryFile)
    return { ok: false, decision: 'fail', reason: message }
  }

  const evidence = parseRegressionEvidence(prBody)
  writeGithubOutput('decision', 'run', outputFile)
  writeGithubOutput('evidence', evidence.kind, outputFile)
  writeGithubOutput('merge_base', mergeBase, outputFile)
  writeGithubOutput('head_sha', headSha, outputFile)
  writeGithubSummary(
    [
      '## Bug Regression Preflight — Run at Base',
      '',
      `Changed test files: ${classified.allTests.length}`,
      `PR body regression evidence: \`${evidence.kind}\`${evidence.detail ? ` (${evidence.detail})` : ''}`,
    ],
    summaryFile,
  )
  return { ok: true, decision: 'run', mergeBase, headSha, classified, evidence }
}

/**
 * Copies ONLY the classified test and helper files from `headSha` into `cwd` (checked out at `mergeBase`).
 *
 * @param {string} cwd
 * @param {string} headSha
 * @param {string[]} filesToCopy
 */
export function overlayTestFilesFromHead(cwd, headSha, filesToCopy) {
  for (const relPath of filesToCopy) {
    const content = execFileSync('git', ['show', `${headSha}:${relPath}`], {
      cwd,
      maxBuffer: 20 * 1024 * 1024,
    })
    const target = path.join(cwd, relPath)
    mkdirSync(path.dirname(target), { recursive: true })
    writeFileSync(target, content)
  }
}

/**
 * The API unit specs moved from Jest to Vitest (AUT-4971). A pull request from before that still has Jest specs and a base
 * without this config, so the files in the working tree decide, not this script.
 */
function backendUnitCommand(cwd, reportPath, files) {
  if (existsSync(path.join(cwd, 'apps/core-api/vitest.config.ts'))) {
    return ['npx', ['--workspace=core-api', 'vitest', 'run', '--maxWorkers=1', '--reporter=json', `--outputFile=${reportPath}`, ...files]]
  }
  return ['npm', ['test', '--workspace=core-api', '--', '--ci', '--runInBand', '--json', `--outputFile=${reportPath}`, ...files]]
}

function runCommand(cmd, args, cwd, env = process.env) {
  return spawnSync(cmd, args, { cwd, env, stdio: 'inherit' }).status ?? 1
}

/**
 * Builds the ordered list of suite execution specs for the classified test files.
 *
 * @param {string} cwd
 * @param {ReturnType<typeof classifyChangedFiles>} classified
 * @param {string} reportDir
 * @param {(cmd: string, args: string[], cwd: string, env?: NodeJS.ProcessEnv) => number} [execRunner]
 */
export function buildSuiteSpecs(cwd, classified, reportDir, execRunner = runCommand) {
  const suites = []
  if (classified.backendUnit.length > 0) {
    const rel = classified.backendUnit.map((f) => f.replace(/^apps\/core-api\//, ''))
    suites.push({
      suite: 'backend-unit',
      reportPath: path.join(reportDir, 'backend-unit.json'),
      run: (rp) => execRunner(...backendUnitCommand(cwd, rp, rel), cwd),
    })
  }
  if (classified.frontendUnit.length > 0) {
    const rel = classified.frontendUnit.map((f) => f.replace(/^apps\/core-web\//, ''))
    suites.push({
      suite: 'frontend-unit',
      reportPath: path.join(reportDir, 'frontend-unit.json'),
      run: (rp) =>
        execRunner('npx', ['--workspace=core-web', 'vitest', 'run', '--reporter=json', `--outputFile=${rp}`, ...rel], cwd),
    })
  }
  if (classified.backendE2e.length > 0) {
    const rel = classified.backendE2e.map((f) => f.replace(/^apps\/core-api\//, ''))
    for (let start = 0; start < rel.length; start += BACKEND_E2E_FILES_PER_PROCESS) {
      const files = rel.slice(start, start + BACKEND_E2E_FILES_PER_PROCESS)
      const batch = start / BACKEND_E2E_FILES_PER_PROCESS + 1
      suites.push({
        suite: 'backend-e2e',
        reportPath: path.join(reportDir, `backend-e2e-${batch}.json`),
        // All batches use the same database, so it is migrated once.
        ...(batch === 1 && {
          prepare: () => execRunner('npm', ['exec', '--workspace=core-api', '--', 'prisma', 'migrate', 'deploy'], cwd),
        }),
        run: (rp) =>
          execRunner('npm', ['run', 'test:e2e', '--workspace=core-api', '--', '--ci', '--runInBand', '--json', `--outputFile=${rp}`, ...files], cwd),
      })
    }
  }
  if (classified.frontendE2e.length > 0) {
    const rel = classified.frontendE2e.map((f) => f.replace(/^apps\/core-web\//, ''))
    const projects = ['--project=chromium', '--project=chromium-dev-server', '--project=chromium-pwa']
    suites.push({
      suite: 'frontend-e2e',
      reportPath: path.join(reportDir, 'frontend-e2e.json'),
      prepare: () => {
        const e2eCode = execRunner('npm', ['run', 'build:e2e', '--workspace=core-web'], cwd)
        if (e2eCode !== 0) {
          return e2eCode
        }
        return execRunner('npm', ['run', 'build:pwa', '--workspace=core-web'], cwd)
      },
      run: (rp) =>
        execRunner('npx', ['--workspace=core-web', 'playwright', 'test', ...projects, '--reporter=json', ...rel], cwd, {
          ...process.env,
          PLAYWRIGHT_JSON_OUTPUT_NAME: rp,
        }),
    })
  }
  return suites
}

function writeBaseRunSummary(evaluation, summaryFile) {
  if (evaluation.ok) {
    const lines = [
      '## Bug Regression at Base — Passed',
      '',
      'The PR regression tests failed on the base branch as expected:',
      '',
      ...evaluation.failedTests.map((t) => `- \`[${t.suite}]\` **${t.name}** (\`${t.file}\`)`),
    ]
    writeGithubSummary(lines, summaryFile)
    return
  }
  if (evaluation.reason === 'tests-passed-on-base') {
    writeGithubSummary(
      [
        '## Bug Regression at Base — Failed',
        '',
        `All ${evaluation.totalPassed} test(s) PASSED on the base branch.`,
        'A bug-fix regression test must fail on the base branch before the fix.',
      ],
      summaryFile,
    )
    return
  }
  if (evaluation.reason === 'suite-load-error') {
    writeGithubSummary(
      [
        '## Bug Regression at Base — Failed (Suite Load/Compile Error)',
        '',
        ...evaluation.failedSuites.map((s) => `- \`[${s.suite}]\` \`${s.file}\`: ${s.message}`),
      ],
      summaryFile,
    )
    return
  }
  writeGithubSummary(
    ['## Bug Regression at Base — Failed (Runner Error)', '', ...evaluation.runnerErrors.map((e) => `- ${e}`)],
    summaryFile,
  )
}

/**
 * Executes the base-branch regression verification:
 * overlays ONLY test/helper files from `headSha` onto `cwd` (at `mergeBase`),
 * runs unit/API tests first and e2e where needed, and passes only if tests fail.
 *
 * @param {{
 *   cwd: string,
 *   mergeBase: string,
 *   headSha: string,
 *   summaryFile?: string,
 *   customSuites?: Array<{ suite: string, run: (reportPath: string) => number }>,
 * }} options
 */
export function runAtBase(options) {
  const { cwd, mergeBase, headSha, summaryFile, customSuites } = options
  const diffOut = execFileSync(
    'git',
    ['diff', '--name-status', '--diff-filter=AMR', mergeBase, headSha],
    { cwd, encoding: 'utf8' },
  )
  const classified = classifyChangedFiles(parseGitNameStatus(diffOut))
  if (classified.allTests.length === 0) {
    writeGithubSummary(['## Bug Regression at Base — Failed', '', 'No new or changed test files found.'], summaryFile)
    return { ok: false, reason: 'no-tests', failedTests: [], failedSuites: [] }
  }

  overlayTestFilesFromHead(cwd, headSha, classified.filesToCopy)
  const reportDir = mkdtempSync(path.join(tmpdir(), 'bug-reg-base-'))
  try {
    const specs = customSuites
      ? customSuites.map((s) => ({ ...s, reportPath: path.join(reportDir, `${s.suite}.json`) }))
      : buildSuiteSpecs(cwd, classified, reportDir)

    const suiteRuns = []
    for (const spec of specs) {
      if (spec.prepare && spec.prepare() !== 0) {
        writeGithubSummary(['## Bug Regression at Base — Failed', '', `Setup failed for ${spec.suite}.`], summaryFile)
        return { ok: false, reason: `${spec.suite}-setup-failed`, failedTests: [], failedSuites: [] }
      }
      const exitCode = spec.run(spec.reportPath)
      suiteRuns.push({ suite: spec.suite, exitCode, reportPath: spec.reportPath })
    }

    const evaluation = evaluateBaseRunResults(suiteRuns)
    writeBaseRunSummary(evaluation, summaryFile)
    return evaluation
  } finally {
    rmSync(reportDir, { recursive: true, force: true })
  }
}

function parseCliArgs(argv) {
  /** @type {Record<string, string>} */
  const args = {}
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i]
    if (token.startsWith('--') && i + 1 < argv.length) {
      args[token.slice(2)] = argv[i + 1]
      i += 1
    }
  }
  return args
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href
if (isMain) {
  const args = parseCliArgs(process.argv.slice(2))
  const mode = args.mode || 'preflight'
  const cwd = process.cwd()

  if (mode === 'preflight') {
    const baseRef = args['base-ref'] || `origin/${process.env.BASE_REF || 'main'}`
    const headSha = args.head || process.env.HEAD_SHA || 'HEAD'
    const labels = process.env.PR_LABELS_JSON ? JSON.parse(process.env.PR_LABELS_JSON) : undefined
    const title = process.env.PR_TITLE
    const result = runPreflight({ cwd, baseRef, headSha, prBody: process.env.PR_BODY ?? '', labels, title })
    if (!result.ok) {
      console.error(result.reason)
      process.exit(1)
    }
    console.log(`Preflight decision: ${result.decision}${result.reason ? ` (${result.reason})` : ''}`)
    process.exit(0)
  }

  if (mode === 'run') {
    if (!args.base || !args.head) {
      console.error('Missing required --base <sha> and --head <sha> arguments')
      process.exit(1)
    }
    const result = runAtBase({ cwd, mergeBase: args.base, headSha: args.head })
    if (!result.ok) {
      console.error(`Base regression check failed: ${result.reason}`)
      process.exit(1)
    }
    console.log(
      `Base regression check passed: ${result.failedTests.length} failing test(s), ${result.failedSuites.length} failing suite(s) on base.`,
    )
    process.exit(0)
  }

  console.error(`Unknown --mode: ${mode}`)
  process.exit(1)
}
