/** The files that differ from the merge base with origin/main: commits, staged, unstaged and new files. */
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { REPO_ROOT } from './check-catalog.mjs'

/** Windows allows 32767 characters per command line. The rest is for the command itself. */
const MAX_ARGUMENT_CHARACTERS = 24_000

export function findMergeBase(base = 'origin/main', repoRoot = REPO_ROOT) {
  return execFileSync('git', ['merge-base', base, 'HEAD'], { cwd: repoRoot, encoding: 'utf8' }).trim()
}

export function listChangedFiles({ repoRoot = REPO_ROOT, base = 'origin/main' } = {}) {
  const git = (...args) => execFileSync('git', args, { cwd: repoRoot, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  const tracked = git('diff', '--name-only', '--no-renames', '-z', findMergeBase(base, repoRoot))
  const untracked = git('ls-files', '--others', '--exclude-standard', '-z')
  return [...new Set(`${tracked}${untracked}`.split('\0').filter(Boolean))].sort()
}

export function onlyExisting(files, repoRoot = REPO_ROOT) {
  return files.filter((file) => existsSync(path.join(repoRoot, file)))
}

/** The matching files, relative to the workspace. */
export function filesOfWorkspace(files, workspace, pattern) {
  const prefix = `${workspace}/`
  return files
    .filter((file) => file.startsWith(prefix))
    .map((file) => file.slice(prefix.length))
    .filter((file) => pattern.test(file))
}

/** Splits a long list so that every part fits on one command line. */
export function splitForCommandLine(files, lengthOf = (file) => file.length + 3, limit = MAX_ARGUMENT_CHARACTERS) {
  const parts = []
  let used = Infinity
  for (const file of files) {
    if (used + lengthOf(file) > limit) {
      parts.push([])
      used = 0
    }
    parts.at(-1).push(file)
    used += lengthOf(file)
  }
  return parts
}
