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
import { parseCliArgs } from './parse-cli-options.mjs'
import { guardrailRepoRoot } from './guardrail-repo-root.mjs'
import { SOURCE_FILE, WEB_ROOT, browserTestGrowth, newFindings, parseNameStatus, parsingError, toAnnotation, toFindings, toGrowthNotice, toSummary, toTotals } from './e2e-flake-lib.mjs'

const USAGE = `Usage: node tools/check-e2e-flake.mjs [options]

  --base <branch>      Report what the committed changes add since the merge base with origin/<branch>
                       (default: print the totals of all files and exit 0)
`

const ARG_SPEC = { value: { '--base': 'base' }, defaults: { base: undefined } }

const repoRoot = guardrailRepoRoot()
const webRoot = path.join(repoRoot, WEB_ROOT)
const blocking = process.env.E2E_FLAKE_BLOCKING === 'true'

const git = (...args) => execFileSync('git', args, { cwd: repoRoot, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })

/** The changed files with their sources before and after. */
function changesSince(base) {
  const mergeBase = git('merge-base', 'HEAD', `origin/${base}`).trim()
  // Specs share much setup code (unrelated ones up to 72 %), so git must not pair a deleted spec with a new one too easily.
  const diff = git('diff', '--name-status', '--find-renames=85%', '-l0', '-z', `${mergeBase}..HEAD`, '--', `${WEB_ROOT}/e2e`)
  return parseNameStatus(diff)
    .filter(({ before, after }) => SOURCE_FILE.test(after ?? before))
    .map(({ before, after }) => ({
      before,
      after,
      sourceBefore: before && git('show', `${mergeBase}:${before}`),
      source: after && git('show', `HEAD:${after}`),
    }))
}

const createLinter = () => new ESLint({ cwd: webRoot, overrideConfigFile: true, overrideConfig: config })
const toRepoPath = (file) => path.relative(repoRoot, file).replaceAll('\\', '/')

async function lintSources(files) {
  const linter = createLinter()
  const results = []
  for (const [file, source] of files) {
    if (file) results.push(...(await linter.lintText(source, { filePath: path.join(repoRoot, file) })))
  }
  return results
}

/** A file that was broken at the merge base has no known findings there, so that a pull request can repair or delete it. */
function readableAtBase(result) {
  if (!parsingError(result)) return true
  console.log(`::warning::${toRepoPath(result.filePath)} could not be parsed at the merge base. All its findings count as new.`)
  return false
}

const addToJobSummary = (text) => {
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${text}\n\n`)
}

/** A hint only, it never fails the run. */
function reportGrowth(changes) {
  const notice = toGrowthNotice(browserTestGrowth(changes))
  if (!notice) return
  addToJobSummary(notice)
  console.log(process.env.GITHUB_ACTIONS === 'true' ? `::notice title=New browser tests::${notice}` : notice)
}

function annotate(findings) {
  if (process.env.GITHUB_ACTIONS !== 'true') return
  for (const finding of findings) console.log(toAnnotation(finding, blocking ? 'error' : 'warning'))
}

function report(findings) {
  const summary = toSummary(findings, blocking)
  annotate(findings)
  addToJobSummary(summary)
  console.log(summary)
}

async function printTotals() {
  console.log(toTotals(toFindings(await createLinter().lintFiles(['e2e']), toRepoPath)))
  return 0
}

async function check(base) {
  const changes = changesSince(base)
  reportGrowth(changes)
  const resultsAtBase = await lintSources(changes.map(({ before, sourceBefore }) => [before, sourceBefore]))
  const atBase = toFindings(resultsAtBase.filter(readableAtBase), toRepoPath)
  const atHead = toFindings(await lintSources(changes.map(({ after, source }) => [after, source])), toRepoPath)
  const findings = newFindings(atHead, atBase, changes)
  if (findings.length === 0) {
    console.log('No new flaky test patterns.')
    return 0
  }
  report(findings)
  return blocking ? 1 : 0
}

async function main() {
  const { base } = parseCliArgs(process.argv.slice(2), ARG_SPEC, USAGE)
  return base ? check(base) : printTotals()
}

try {
  process.exitCode = await main()
} catch (error) {
  console.error(error)
  console.log(`::${blocking ? 'error' : 'warning'}::The flaky test pattern check could not run: ${error.message}`)
  process.exitCode = blocking || process.env.CI !== 'true' ? 2 : 0
}
