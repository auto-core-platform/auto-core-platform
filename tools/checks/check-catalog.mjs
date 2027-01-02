/**
 * The memory-heavy local checks. `npm run check -- <name> [arguments]` starts them through run-check.mjs.
 * `memoryMb` is what a run reserves on this computer: the measured peak with some room, see
 * docs/internal/05-Runbooks/local-checks.md.
 */
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')

/** Four checkers can shorten the first run but need about 1.5 GB more. Later runs use the saved state and take 3 to 5 seconds. */
const ONE_CHECKER = ['--checkers', '1']
const TSC = ['node_modules/@typescript/native/bin/tsc']

const eslintCache = (folder) => ['--cache', '--cache-strategy', 'content', '--cache-location', `node_modules/.cache/${folder}/`]

/**
 * ADR-0017: only the local type-aware lint uses the experimental native backend of typescript-eslint; CI and
 * `npm run lint` keep the classic one. Off for one run: TYPESCRIPT_ESLINT_EXPERIMENTAL_BACKEND=classic. Off for all:
 * remove `env` from 'api-lint'.
 */
const NATIVE_LINT_BACKEND = Object.freeze({ TYPESCRIPT_ESLINT_EXPERIMENTAL_BACKEND: 'tsgo' })

export const CHECKS = Object.freeze({
  'api-lint': {
    description: 'Type-aware ESLint for backend files',
    cwd: 'apps/core-api',
    bin: { package: 'eslint', file: 'bin/eslint.js' },
    needsArguments: 'files below apps/core-api, for example src/health.controller.ts',
    env: NATIVE_LINT_BACKEND,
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
    bin: { package: 'vitest', file: 'vitest.mjs' },
    args: ['run'],
    needsArguments: 'spec files below apps/core-api, for example src/health.controller.spec.ts',
    memoryMb: 4096,
  },
  'api-test-related': {
    description: 'Backend unit tests that import the given files',
    cwd: 'apps/core-api',
    bin: { package: 'vitest', file: 'vitest.mjs' },
    args: ['related', '--run', '--passWithNoTests'],
    needsArguments: 'source or spec files below apps/core-api',
    memoryMb: 6656,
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
  'web-test-related': {
    description: 'Frontend unit tests that import the given files',
    cwd: 'apps/core-web',
    bin: { package: 'vitest', file: 'vitest.mjs' },
    args: ['related', '--run', '--passWithNoTests'],
    needsArguments: 'source or test files below apps/core-web',
    memoryMb: 6144,
  },
  'prisma-generate': {
    description: 'Prisma Client for the current schema',
    cwd: 'apps/core-api',
    bin: { package: 'prisma', file: 'build/index.js' },
    args: ['generate'],
    memoryMb: 1024,
  },
  fallow: {
    description: 'Fallow audit against origin/main, also of uncommitted files',
    cwd: '.',
    bin: { package: 'fallow', file: 'bin/fallow' },
    args: ['audit', '--base', 'origin/main', '--gate', 'new-only'],
    memoryMb: 3072,
    reusePass: true,
  },
  'fallow-guard': {
    description: 'Architecture rules of files: where they may import from',
    cwd: '.',
    bin: { package: 'fallow', file: 'bin/fallow' },
    args: ['guard'],
    needsArguments: 'files relative to the repository, for example apps/core-api/src/health.controller.ts',
    memoryMb: 1024,
  },
})

/** Path of a package's own start file. The package can sit in the root or in the workspace `node_modules`. */
function resolveBin({ package: name, file }, cwd) {
  try {
    const manifest = createRequire(path.join(cwd, 'package.json')).resolve(`${name}/package.json`)
    return path.join(path.dirname(manifest), file)
  } catch (error) {
    throw new Error(`"${name}" is not installed. Run npm ci first.`, { cause: error })
  }
}

function startArgs(check, cwd) {
  if (check.bin) return [resolveBin(check.bin, cwd)]
  return check.script.map((file) => path.join(REPO_ROOT, file))
}

/** `args` is worked out when the check starts, so that a plan can be printed without installed packages. */
const lazyArgs = (command, buildArgs) => Object.defineProperty(command, 'args', { get: buildArgs, enumerable: true })

/** The Node arguments and folder of a check. Every check is a Node process, so no shell has to quote its arguments. */
export function buildCheckCommand(name, extraArgs = []) {
  const check = Object.hasOwn(CHECKS, name) ? CHECKS[name] : undefined
  if (!check) throw new Error(`Unknown check "${name}". Known: ${Object.keys(CHECKS).join(', ')}`)
  if (check.needsArguments && extraArgs.length === 0) {
    throw new Error(`"${name}" needs arguments: ${check.needsArguments}`)
  }
  const cwd = path.join(REPO_ROOT, check.cwd)
  return lazyArgs({ name, cwd, extraArgs, env: check.env, memoryMb: check.memoryMb, reusePass: check.reusePass }, () => [
    ...startArgs(check, cwd),
    ...(check.args ?? []),
    ...extraArgs,
  ])
}

/** An npm script, `name` in the root or `name@workspace`. */
export function buildScriptCommand(script, env = process.env) {
  const [name, workspace] = script.split('@')
  return lazyArgs({ name: script, cwd: REPO_ROOT, memoryMb: 768 }, () => {
    if (!env.npm_execpath) throw new Error('Start this check through npm: npm run verify:changed')
    return [env.npm_execpath, 'run', '--silent', name, ...(workspace ? [`--workspace=${workspace}`] : [])]
  })
}

/** A script of this repository, started with Node. */
export function buildToolCommand(file, args = [], memoryMb = 512) {
  return { name: path.basename(file, '.mjs'), cwd: REPO_ROOT, memoryMb, args: [file, ...args] }
}

export function buildNodeTestCommand(files) {
  return {
    name: 'node-tests',
    label: `node-tests (${files.length} files)`,
    cwd: REPO_ROOT,
    memoryMb: 768,
    args: ['--test', ...files],
  }
}
