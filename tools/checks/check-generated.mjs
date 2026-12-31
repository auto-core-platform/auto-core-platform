#!/usr/bin/env node
/**
 * Generates a file again and fails when its content changes. Unlike `openapi:check`, it compares with the file on disk
 * and not with the git index, so a correct file does not have to be staged first.
 * Usage: node tools/checks/check-generated.mjs <file> <npm script> <workspace>
 */
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { REPO_ROOT } from './check-catalog.mjs'
import { isMain } from './is-main.mjs'

/** Git may check files out with CRLF, generators write LF. */
const readText = (file) => (existsSync(file) ? readFileSync(file, 'utf8').replaceAll('\r\n', '\n') : null)

/** Resolves with 0 when the file was up to date. */
export function checkGenerated(file, generate) {
  const before = readText(file)
  const status = generate()
  if (status !== 0) return status ?? 1
  if (readText(file) === before) return 0
  console.error(`${path.relative(REPO_ROOT, file)} was out of date. It is generated now: check the change and commit it.`)
  return 1
}

function main([file, script, workspace]) {
  const npm = process.env.npm_execpath
  if (!file || !script || !workspace || !npm) throw new Error('Start it through npm run verify:changed')
  return checkGenerated(path.join(REPO_ROOT, file), () => {
    const args = [npm, 'run', '--silent', script, `--workspace=${workspace}`]
    return spawnSync(process.execPath, args, { cwd: REPO_ROOT, stdio: 'inherit' }).status
  })
}

if (isMain(import.meta.url)) {
  try {
    process.exitCode = main(process.argv.slice(2))
  } catch (error) {
    console.error(error.message)
    process.exitCode = 2
  }
}
