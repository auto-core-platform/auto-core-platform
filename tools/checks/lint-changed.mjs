#!/usr/bin/env node
/**
 * Lints the files that differ from origin/main.
 * `npm run lint:fast`: formatting and the rules without type information. `npm run lint:changed`: these, then the
 * type-aware rules. CI lints all files, because a changed type can cause an error in an unchanged file.
 */
import { filesOfWorkspace, listChangedFiles, onlyExisting, splitForCommandLine } from './changed-files.mjs'
import { buildCheckCommand } from './check-catalog.mjs'
import { isMain } from './is-main.mjs'
import { runSteps } from './run-steps.mjs'

const API = 'apps/core-api'
/** Same folders as the lint glob of apps/core-api/scripts/lint-sharded.mjs. */
const API_LINTED = /^(src|test|scripts)\/.*\.ts$/
/** Same files as the `format:check` script of apps/core-api. */
const API_FORMATTED = /^src\/(?!.*\.spec(\.support)?\.ts$).*\.ts$/
const WEB_LINTED = /\.(ts|tsx|js|mjs)$/

const commandsFor = (name, files, options = []) =>
  splitForCommandLine(files).map((part) => buildCheckCommand(name, [...options, ...part]))

/** Groups of checks for the changed files, the quick ones first. */
export function planLint(changedFiles, { typed }) {
  const apiFiles = filesOfWorkspace(changedFiles, API, API_LINTED)
  // Some web files are ignored by the config. Naming one is no mistake here.
  const eslintOptions = ['--no-warn-ignored']
  const quick = [
    ...commandsFor('api-format', filesOfWorkspace(changedFiles, API, API_FORMATTED)),
    ...commandsFor('api-lint-fast', apiFiles, eslintOptions),
    ...commandsFor('web-lint', filesOfWorkspace(changedFiles, 'apps/core-web', WEB_LINTED), eslintOptions),
  ]
  const slow = typed ? commandsFor('api-lint', apiFiles, eslintOptions).map((command) => [command]) : []
  return [quick, ...slow]
}

async function main(argv) {
  const files = onlyExisting(listChangedFiles())
  const groups = planLint(files, { typed: argv.includes('--typed') })
  if (groups.flat().length === 0) console.error('No changed files to lint.')
  return runSteps(groups)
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
