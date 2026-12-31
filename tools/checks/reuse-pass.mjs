/**
 * Remembers that a check passed, so that the same check on the same commit does not run again.
 * Only passes are kept, and only for a clean working tree: everything that can change the result is in the key.
 */
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { REPO_ROOT } from './check-catalog.mjs'

/** Raise it when the key or the file changes. */
const FORMAT = 1
/** Not in git, but they decide which imports Fallow can resolve. */
const INSTALLED = ['node_modules/.package-lock.json', 'node_modules/.prisma/client/schema.prisma']

function describeState({ args, cwd }, repoRoot) {
  const git = (...gitArgs) => execFileSync('git', gitArgs, { cwd: repoRoot, encoding: 'utf8', stdio: 'pipe' }).trim()
  if (git('status', '--porcelain', '--untracked-files=all') !== '') return null
  const bases = args.filter((_, index) => args[index - 1] === '--base')
  return {
    format: FORMAT,
    platform: `${process.platform}-${process.arch}`,
    cwd,
    args,
    head: git('rev-parse', 'HEAD'),
    // The commit, because origin/main moves.
    bases: bases.map((base) => git('rev-parse', '--verify', `${base}^{commit}`)),
    installed: INSTALLED.map((file) => path.join(repoRoot, file)).map((file) => (existsSync(file) ? readFileSync(file, 'utf8') : null)),
  }
}

/** The key of a run, or null when its result must not be reused. */
export function passKey(command, { env = process.env, repoRoot = REPO_ROOT } = {}) {
  if (env.CI || Object.keys(env).some((name) => name.toUpperCase().startsWith('FALLOW_'))) return null
  const state = describeState(command, repoRoot)
  return state && createHash('sha256').update(JSON.stringify(state)).digest('hex')
}

function readPasses(file) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    return {}
  }
}

export const isKnownPass = (command, key, file) => key !== null && readPasses(file)[command.name] === key

/** Call it with the key from before the run. A commit or an edit during the run changes the key, then nothing is kept. */
export function rememberPass(command, key, file, options) {
  if (key === null || passKey(command, options) !== key) return
  mkdirSync(path.dirname(file), { recursive: true })
  writeFileSync(file, JSON.stringify({ ...readPasses(file), [command.name]: key }))
}
