/**
 * The memory-heavy local checks. `npm run check -- <name> [arguments]` starts them through run-check.mjs.
 * `memoryMb` is what a run reserves on this computer: the measured peak with some room, see
 * docs/internal/05-Runbooks/local-checks.md.
 */
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')

const TSC = ['node_modules/@typescript/native/bin/tsc']

export const CHECKS = Object.freeze({
  'api-lint': {
    description: 'Type-aware ESLint for backend files',
    cwd: 'apps/core-api',
    bin: { package: 'eslint', file: 'bin/eslint.js' },
    needsArguments: 'files below apps/core-api, for example src/health.controller.ts',
    memoryMb: 4096,
  },
  'api-types': {
    description: 'Backend type check without output files',
    cwd: 'apps/core-api',
    script: TSC,
    args: ['-p', 'tsconfig.build.json', '--noEmit', '--incremental', 'false'],
    memoryMb: 6144,
  },
  'api-types-spec': {
    description: 'Type check of the backend specs',
    cwd: 'apps/core-api',
    script: TSC,
    args: ['-p', 'tsconfig.spec.json'],
    memoryMb: 8192,
  },
  'api-test': {
    description: 'Backend unit tests',
    cwd: 'apps/core-api',
    nodeArgs: ['--max-old-space-size=12288', '--experimental-vm-modules'],
    script: ['node_modules/jest/bin/jest.js'],
    needsArguments: 'spec files below apps/core-api, for example src/health.controller.spec.ts',
    memoryMb: 4096,
  },
  'web-lint': {
    description: 'ESLint for frontend files, with cache',
    cwd: 'apps/core-web',
    bin: { package: 'eslint', file: 'bin/eslint.js' },
    args: ['--cache', '--cache-strategy', 'content', '--cache-location', 'node_modules/.cache/eslint/'],
    needsArguments: 'files below apps/core-web, or . for all of them',
    memoryMb: 3072,
  },
  'web-types': {
    description: 'Frontend type check',
    cwd: 'apps/core-web',
    script: TSC,
    args: ['-b', '--checkers', '1'],
    memoryMb: 4096,
  },
  'web-test': {
    description: 'Frontend unit tests',
    cwd: 'apps/core-web',
    bin: { package: 'vitest', file: 'vitest.mjs' },
    args: ['run'],
    needsArguments: 'test files below apps/core-web, for example src/agents-md.test.ts',
    memoryMb: 4096,
  },
  fallow: {
    description: 'Fallow audit of the committed changes against origin/main',
    cwd: '.',
    npmExec: 'fallow@4.0.1',
    args: ['audit', '--base', 'origin/main', '--gate', 'new-only'],
    memoryMb: 3072,
  },
})

/** Path of a package's own start file. The package can sit in the root or in the workspace `node_modules`. */
function resolveBin({ package: name, file }, cwd) {
  const manifest = createRequire(path.join(cwd, 'package.json')).resolve(`${name}/package.json`)
  return path.join(path.dirname(manifest), file)
}

function npmExecArgs(spec, env) {
  if (!env.npm_execpath) throw new Error('Start this check through npm: npm run check -- <name>')
  return [env.npm_execpath, 'exec', '--yes', '--', spec]
}

function startArgs(check, cwd, env) {
  if (check.npmExec) return npmExecArgs(check.npmExec, env)
  if (check.bin) return [resolveBin(check.bin, cwd)]
  return check.script.map((file) => path.join(REPO_ROOT, file))
}

/** The Node arguments and folder of a check. Every check is a Node process, so no shell has to quote its arguments. */
export function buildCheckCommand(name, extraArgs = [], env = process.env) {
  const check = Object.hasOwn(CHECKS, name) ? CHECKS[name] : undefined
  if (!check) throw new Error(`Unknown check "${name}". Known: ${Object.keys(CHECKS).join(', ')}`)
  if (check.needsArguments && extraArgs.length === 0) {
    throw new Error(`"${name}" needs arguments: ${check.needsArguments}`)
  }
  const cwd = path.join(REPO_ROOT, check.cwd)
  return {
    name,
    cwd,
    memoryMb: check.memoryMb,
    args: [...(check.nodeArgs ?? []), ...startArgs(check, cwd, env), ...(check.args ?? []), ...extraArgs],
  }
}
