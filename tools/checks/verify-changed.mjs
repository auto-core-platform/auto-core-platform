#!/usr/bin/env node
/**
 * Runs the checks that the files changed against origin/main need, cheap ones first, and stops at the first failure.
 * Usage: npm run verify:changed [-- --plan | --quick]
 */
import { parseCliArgs } from '../parse-cli-options.mjs'
import { findMergeBase, listChangedFiles } from './changed-files.mjs'
import { isMain } from './is-main.mjs'
import { planVerify } from './plan-verify.mjs'
import { runSteps } from './run-steps.mjs'

const USAGE = `Usage: npm run verify:changed -- [options]

  --plan    print the checks without running them
  --quick   only formatting, fast lint, guards and related tests; no type checks, no type-aware lint, no Fallow
  --base    compare with this commit instead of origin/main`

const SPEC = { boolean: { '--plan': 'plan', '--quick': 'quick' }, value: { '--base': 'base' }, defaults: { base: 'origin/main' } }

function describePlan({ groups, leftToCi }, fileCount) {
  const steps = groups.map((group, index) => `  ${index + 1}. ${group.map((command) => command.label ?? command.name).join(', ')}`)
  const notes = leftToCi.map((note) => `  left to CI: ${note}`)
  return [`${fileCount} changed files`, ...steps, ...notes].join('\n')
}

async function main(argv) {
  const options = parseCliArgs(argv, SPEC, USAGE)
  const files = listChangedFiles({ base: options.base })
  const plan = planVerify(files, { ...options, base: findMergeBase(options.base) })
  console.error(describePlan(plan, files.length))
  return options.plan || runSteps(plan.groups)
}

if (isMain(import.meta.url)) {
  main(process.argv.slice(2)).then(
    (passed) => {
      process.exitCode = passed ? 0 : 1
    },
    (error) => {
      console.error(error.message)
      process.exitCode = 2
    },
  )
}
