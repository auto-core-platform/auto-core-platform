#!/usr/bin/env node
/**
 * Reports new flaky test patterns in the Playwright specs. Findings fail the run only with E2E_FLAKE_BLOCKING=true, which
 * .github/workflows/build.yaml sets for pull requests.
 *
 * Exit codes: 0 nothing new, or advisory mode; 1 new findings in blocking mode; 2 usage/setup error in blocking mode.
 */
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { ESLint } from 'eslint'
import config from '../apps/core-web/eslint-e2e-flake.config.js'
import { listChangedPathsAgainstBase } from '../.github/scripts/risk-from-paths.mjs'
import { parseCheckOptions } from './parse-cli-options.mjs'
import { guardrailRepoRoot } from './guardrail-repo-root.mjs'
import { BASELINE_FILE, WEB_ROOT, newFindings, toAnnotation, toBaselineJson, toFindings, toSummary } from './e2e-flake-lib.mjs'

const USAGE = `Usage: node tools/check-e2e-flake.mjs [options]

  --base <branch>      Check only the files changed since the merge base with origin/<branch>, and accept what they already
                       contained there (default: every file)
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

const createLinter = () => new ESLint({ cwd: webRoot, overrideConfigFile: true, overrideConfig: config })
const toRepoPath = (file) => path.relative(repoRoot, file).replaceAll('\\', '/')

async function lint(files) {
  if (files.length === 0) return []
  return toFindings(await createLinter().lintFiles(files), toRepoPath)
}

/** What the files contained at the merge base: a pull request answers only for the findings that it adds. */
async function lintAtBase(files, base) {
  const git = (...args) => execFileSync('git', args, { cwd: repoRoot, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  const mergeBase = git('merge-base', 'HEAD', `origin/${base}`).trim()
  const linter = createLinter()
  const findings = []
  for (const file of files) {
    const repoPath = `${WEB_ROOT}/${file}`
    if (!git('ls-tree', '--name-only', mergeBase, '--', repoPath)) continue
    const results = await linter.lintText(git('show', `${mergeBase}:${repoPath}`), { filePath: path.join(repoRoot, repoPath) })
    findings.push(...toFindings(results, toRepoPath))
  }
  return findings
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
  const files = filesToLint(base)
  const baseline = JSON.parse(fs.readFileSync(baselinePath, 'utf8'))
  const atBase = JSON.parse(toBaselineJson(base ? await lintAtBase(files, base) : []))
  const findings = newFindings(await lint(files), baseline, atBase)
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
