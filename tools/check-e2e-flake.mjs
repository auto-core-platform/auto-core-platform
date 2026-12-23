#!/usr/bin/env node
/**
 * Reports new flaky test patterns in the Playwright specs. Advisory: findings do not fail the run unless
 * E2E_FLAKE_BLOCKING=true (set in .github/workflows/build.yaml).
 *
 * Exit codes: 0 nothing new, or advisory mode; 1 new findings in blocking mode; 2 usage/setup error in blocking mode.
 */
import fs from 'node:fs'
import path from 'node:path'
import { ESLint } from 'eslint'
import config from '../apps/core-web/eslint-e2e-flake.config.js'
import { listChangedPathsAgainstBase } from '../.github/scripts/risk-from-paths.mjs'
import { parseCheckOptions } from './parse-cli-options.mjs'
import { guardrailRepoRoot } from './guardrail-repo-root.mjs'
import { BASELINE_FILE, WEB_ROOT, newFindings, toAnnotation, toBaselineJson, toFindings, toSummary } from './e2e-flake-lib.mjs'

const USAGE = `Usage: node tools/check-e2e-flake.mjs [options]

  --base <branch>      Check only the files changed since the merge base with origin/<branch> (default: every file)
  --baseline <file>    Committed baseline (default: ${BASELINE_FILE})
  --update-baseline    Rewrite the baseline with the current findings and exit 0
`

const ARG_SPEC = {
  boolean: { '--update-baseline': 'updateBaseline' },
  value: { '--baseline': 'baselinePath', '--base': 'base' },
  defaults: { updateBaseline: false, baselinePath: BASELINE_FILE, base: undefined },
}

const repoRoot = guardrailRepoRoot()
const webRoot = path.join(repoRoot, WEB_ROOT)
const blocking = process.env.E2E_FLAKE_BLOCKING === 'true'

function filesToLint(base) {
  if (!base) return ['e2e']
  return listChangedPathsAgainstBase(repoRoot, base)
    .filter((file) => file.startsWith(`${WEB_ROOT}/e2e/`) && file.endsWith('.ts') && fs.existsSync(path.join(repoRoot, file)))
    .map((file) => path.relative(WEB_ROOT, file))
}

async function lint(files) {
  if (files.length === 0) return []
  const eslint = new ESLint({ cwd: webRoot, overrideConfigFile: true, overrideConfig: config })
  const results = await eslint.lintFiles(files)
  return toFindings(results, (file) => path.relative(repoRoot, file).replaceAll('\\', '/'))
}

function annotate(findings) {
  if (process.env.GITHUB_ACTIONS !== 'true') return
  for (const finding of findings) console.log(toAnnotation(finding, blocking ? 'error' : 'warning'))
}

function report(findings) {
  const summary = toSummary(findings, blocking)
  annotate(findings)
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${summary}\n`)
  console.log(summary)
}

async function updateBaseline({ baselinePath }) {
  if (process.env.CI === 'true') throw new Error('Refusing --update-baseline in CI.')
  const findings = await lint(filesToLint())
  fs.writeFileSync(baselinePath, toBaselineJson(findings))
  console.log(`Baseline written with ${findings.length} finding(s).`)
  return 0
}

async function check({ base, baselinePath }) {
  const findings = newFindings(await lint(filesToLint(base)), JSON.parse(fs.readFileSync(baselinePath, 'utf8')))
  if (findings.length === 0) {
    console.log('No new flaky test patterns.')
    return 0
  }
  report(findings)
  return blocking ? 1 : 0
}

async function main() {
  const options = parseCheckOptions(process.argv.slice(2), ARG_SPEC, USAGE, ['baselinePath'])
  return options.updateBaseline ? updateBaseline(options) : check(options)
}

try {
  process.exitCode = await main()
} catch (error) {
  console.error(error)
  console.log(`::${blocking ? 'error' : 'warning'}::The flaky test pattern check could not run: ${error.message}`)
  process.exitCode = blocking || process.env.CI !== 'true' ? 2 : 0
}
