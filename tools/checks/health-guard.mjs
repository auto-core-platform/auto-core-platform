#!/usr/bin/env node
/**
 * Lists the architecture rules (Fallow zones) of files before they are changed: which folders they may import from.
 * Usage: npm run health:guard [-- <files>]   Without files: the ones that differ from origin/main.
 */
import { listChangedFiles, onlyExisting } from './changed-files.mjs'
import { buildCheckCommand } from './check-catalog.mjs'
import { isMain } from './is-main.mjs'
import { runCommand } from './run-check.mjs'

const SOURCE = /^apps\/.*\.(ts|tsx)$/

async function main(argv) {
  const files = argv.length > 0 ? argv : onlyExisting(listChangedFiles()).filter((file) => SOURCE.test(file))
  if (files.length === 0) {
    console.error('No changed source files. Name one: npm run health:guard -- apps/core-api/src/health.controller.ts')
    return 0
  }
  return (await runCommand(buildCheckCommand('fallow-guard', files))).exitCode
}

if (isMain(import.meta.url)) {
  main(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code
    },
    (error) => {
      console.error(error.message)
      process.exitCode = 2
    },
  )
}
