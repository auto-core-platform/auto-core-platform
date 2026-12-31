/**
 * The memory-heavy local checks. `npm run check -- <name> [arguments]` starts them through run-check.mjs.
 * `memoryMb` is what a run reserves on this computer: the measured peak with some room, see
 * docs/internal/05-Runbooks/local-checks.md.
 */
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')

/** More checkers save a third of a first spec check but need 2 GB more. */
const ONE_CHECKER = ['--checkers', '1']
const TSC = ['node_modules/@typescript/native/bin/tsc']

const eslintCache = (folder) => ['--cache', '--cache-strategy', 'content', '--cache-location', `node_modules/.cache/${folder}/`]

export const CHECKS = Object.freeze({
  'api-lint': {
    description: 'Type-aware ESLint for backend files',
    cwd: 'apps/core-api',
    bin: { package: 'eslint', file: 'bin/eslint.js' },
    needsArguments: 'files below apps/core-api, for example src/health.controller.ts',
    memoryMb: 4608,
  },
  'api-lint-fast': {
    description: 'Backend ESLint rules that need no type information, with cache',
    cwd: 'apps/core-api',
    bin: { package: 'eslint', file: 'bin/eslint.js' },
    args: ['--config', 'eslint.fast.config.mjs', ...eslintCache('eslint-fast')],
    needsArguments: 'files below apps/core-api, or "src/**/*.ts" for all of them',
    memoryMb: 1536,
  },
  'api-format': {
    description: 'Backend formatting',
    cwd: 'apps/core-api',
    bin: { package: 'prettier', file: 'bin/prettier.cjs' },
    args: ['--check', '--ignore-path', '.prettierignore', '--cache', '--cache-strategy', 'content'],
    needsArguments: 'files below apps/core-api, or "src/**/*.ts" for all of them',
    memoryMb: 1024,
  },
  'api-types': {
    description: 'Backend type check without output files',
    cwd: 'apps/core-api',
    script: TSC,
    // Its own state file: the one in dist belongs to the build.
    args: [
      ...['-p', 'tsconfig.build.json', '--noEmit', ...ONE_CHECKER],
      ...['--tsBuildInfoFile', 'node_modules/.cache/checks/api-types.tsbuildinfo'],
    ],
    memoryMb: 4608,
  },
  'api-types-spec': {
    description: 'Type check of the backend specs',
    cwd: 'apps/core-api',
    script: TSC,
    args: ['-p', 'tsconfig.spec.json', ...ONE_CHECKER],
    memoryMb: 5632,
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
    args: eslintCache('eslint'),
    needsArguments: 'files below apps/core-web, or . for all of them',
    memoryMb: 3072,
  },
  'web-types': {
    description: 'Frontend type check',
    cwd: 'apps/core-web',
    script: TSC,
    args: ['-b', ...ONE_CHECKER],
    memoryMb: 3072,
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
    description: 'Fallow audit of the changes against origin/main',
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
