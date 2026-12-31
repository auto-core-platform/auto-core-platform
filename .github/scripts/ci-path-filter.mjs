import { execFileSync } from 'node:child_process'
import { appendFileSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { normalizeRepoPath } from './codeowners-match-lib.mjs'
import { parseGitDiffNameOnlyZ } from './risk-from-paths.mjs'

export const ALL_TRUE_OUTPUTS = Object.freeze({
  backend: true,
  frontend: true,
  docker: true,
  infra: true,
  api_contract_code: true,
  einvoice_validator: true,
})

const LOCALE_LANGUAGES = ['de', 'en']

/**
 * Locale namespaces that core-api never reads: not at runtime, not in seeds, unit specs or e2e specs. A change to one of
 * them needs only the frontend jobs. Every other locale file keeps the backend jobs, also a new namespace or language.
 * `locale-namespace-guard.test.mjs` fails when core-api starts to read one of them: then remove it here.
 */
export const FRONTEND_ONLY_LOCALE_NAMESPACES = Object.freeze([
  'agent',
  'common',
  'customers',
  'glossary',
  'hr',
  'platform',
  'reports',
  'sales',
  'vehicleStock',
  'vehicles',
])

const FRONTEND_ONLY_LOCALE_FILES = new Set(
  LOCALE_LANGUAGES.flatMap((language) =>
    FRONTEND_ONLY_LOCALE_NAMESPACES.map((namespace) => `locales/${language}/${namespace}.json`.toLowerCase()),
  ),
)

const DOCS_AND_AUXILIARY_PREFIXES = [
  'docs/',
  'docs-site/',
  '.claude/',
  '.agents/',
  'tools/agent-context-audit/',
]

const DOCS_AND_AUXILIARY_EXACT = new Set([
  '.mintignore',
  'license',
  '.github/pull_request_template.md',
  '.github/dependabot.yml',
  '.github/workflows/check-baseline.yaml',
  '.github/workflows/docs-links.yaml',
  '.github/workflows/pr-body.yaml',
  '.github/workflows/pr-hints.yaml',
  '.github/workflows/gate-override.yaml',
  'tools/docs-i18n-pages.mjs',
  'tools/patch-docs-json-i18n.mjs',
  'tools/verify-mintignore.mjs',
])

const DOCS_AND_AUXILIARY_SCRIPT_PREFIXES = [
  '.github/scripts/adr-links.',
  '.github/scripts/docs-check',
  '.github/scripts/migration-overlap-check',
  '.github/scripts/risk-from-paths',
  '.github/scripts/ui-screenshots-check',
  '.github/scripts/verify-gate-override',
  '.github/scripts/check-codeowners-coverage',
  '.github/scripts/codeowners-',
  '.github/scripts/check-firebase-duplicates',
  '.github/scripts/bug-regression-at-base',
  'tools/checks/',
  'tools/verify-mintlify-site',
  'tools/ui-audit/',
  'tools/worktree/',
]

const BACKEND_EXACT_OR_PREFIX = [
  'apps/core-api/',
  'tools/tenant-restore/',
  'tools/check-cloudbuild-env',
  'tools/check-e2e-date-literals',
  'tools/e2e-date-literals',
  'tools/system-prisma-service-getters',
  'tools/recipient-allowlist-exports',
  'cloudbuild.yaml',
  'cloudbuild.staging.yaml',
  '.cursor/dockerfile',
]

const FRONTEND_EXACT_OR_PREFIX = [
  'apps/core-web/',
  'tools/check-golden-tags',
  'tools/golden-tags',
  'tools/check-e2e-flake',
  'tools/e2e-flake',
  'tools/flaky-report',
  '.github/workflows/ui-e2e-full.yaml',
  'tools/i18n-check',
  'tools/verify-build-chunks',
  'tools/check-interaction-baselines',
  'tools/interaction-baselines',
  '.github/scripts/run-ui-smoke',
  '.github/workflows/ui-visual.yaml',
  '.github/workflows/ui-burn-in.yaml',
  '.github/workflows/flaky-report.yaml',
  'firebase.json',
  '.firebaserc',
]

/** API files that the error code list and the texts of the web bundle are generated from. */
const ERROR_CODE_SOURCES = [
  'apps/core-api/src/common/errors/catalog/',
  'apps/core-api/src/common/errors/public-error-code-registry.generated.json',
]

const SHARED_CODE_PREFIXES = [
  'tools/error-code',
  'tools/error-de-',
  'tools/generate-public-error-registry',
  'tools/public-error-registry',
  'tools/ci-shard-lib',
  '.github/workflows/e2e-fullstack.yaml',
]

const SHARED_ROOT_WITHOUT_INFRA = [
  'package.json',
  'package-lock.json',
  '.nvmrc',
  '.gitignore',
  '.fallowrc.json',
  'locales/',
  'tools/check-spec-quality',
  'tools/spec-quality',
  'tools/check-allowlist-growth',
  'tools/allowlist-growth',
  'tools/guardrail-',
  'tools/parse-cli-options.mjs',
  '.github/scripts/run-guardrail-judges-at-base',
  '.github/codeowners',
]

function matchesAny(value, patterns) {
  return patterns.some((pattern) =>
    pattern.endsWith('/') ? value.startsWith(pattern) : value === pattern || value.startsWith(pattern),
  )
}

function isPureDocsOrAuxiliary(lowerPath) {
  if (lowerPath.endsWith('.md') || lowerPath.endsWith('.mdx')) {
    return true
  }
  if (lowerPath.startsWith('.cursor/') && lowerPath !== '.cursor/dockerfile') {
    return true
  }
  if (DOCS_AND_AUXILIARY_EXACT.has(lowerPath)) {
    return true
  }
  return (
    matchesAny(lowerPath, DOCS_AND_AUXILIARY_PREFIXES) ||
    matchesAny(lowerPath, DOCS_AND_AUXILIARY_SCRIPT_PREFIXES)
  )
}

const ALL_KEYS = Object.keys(ALL_TRUE_OUTPUTS)

const PATH_RULES = [
  { match: (p) => p.startsWith('infra/'), enable: ['infra'] },
  { match: (p) => p === '.dockerignore', enable: ['docker'] },
  {
    match: (p) => p.startsWith('apps/core-api/einvoice-validator/'),
    enable: ['backend', 'docker', 'api_contract_code', 'einvoice_validator'],
  },
  { match: (p) => matchesAny(p, ERROR_CODE_SOURCES), enable: ['backend', 'frontend', 'docker', 'api_contract_code'] },
  { match: (p) => matchesAny(p, BACKEND_EXACT_OR_PREFIX), enable: ['backend', 'docker', 'api_contract_code'] },
  { match: (p) => matchesAny(p, FRONTEND_EXACT_OR_PREFIX), enable: ['frontend', 'api_contract_code'] },
  { match: (p) => matchesAny(p, SHARED_CODE_PREFIXES), enable: ['backend', 'frontend', 'api_contract_code'] },
  { match: (p) => isPureDocsOrAuxiliary(p), enable: [] },
  // Without api_contract_code: the ESM, OpenAPI, API type, API route and DTO checks behind it read no locale file.
  { match: (p) => FRONTEND_ONLY_LOCALE_FILES.has(p), enable: ['frontend'] },
  { match: (p) => matchesAny(p, SHARED_ROOT_WITHOUT_INFRA), enable: ['backend', 'frontend', 'docker', 'api_contract_code'] },
]

function domainsForPath(lowerPath) {
  const rule = PATH_RULES.find((entry) => entry.match(lowerPath))
  // Fail closed for build.yaml, .github/actions/*, ci-path-filter*, or unknown root files.
  return rule ? rule.enable : ALL_KEYS
}

function applyPathDomains(out, rawPath) {
  const normalized = normalizeRepoPath(rawPath)
  if (!normalized) return
  for (const key of domainsForPath(normalized.toLowerCase())) {
    out[key] = true
  }
}

/**
 * Classifies changed repo-relative paths into CI domain booleans.
 * Fails closed: empty lists or unrecognized files enable all relevant checks.
 *
 * @param {string[]} paths
 * @returns {{ backend: boolean, frontend: boolean, docker: boolean, infra: boolean, api_contract_code: boolean, einvoice_validator: boolean }}
 */
export function classifyChangedPaths(paths) {
  if (!Array.isArray(paths) || paths.length === 0) {
    return { ...ALL_TRUE_OUTPUTS }
  }

  const out = {
    backend: false,
    frontend: false,
    docker: false,
    infra: false,
    api_contract_code: false,
    einvoice_validator: false,
  }

  for (const rawPath of paths) {
    applyPathDomains(out, rawPath)
  }

  return out
}

/**
 * Shards per job. Goal: a pull request run under 5 minutes, a merge queue run under 10.
 * GitHub runs at most 180 jobs of this account at once and the queue builds 5 entries in parallel, so a queue entry has at
 * most 36 jobs at the same time. Nobody waits for the run on main, so it takes the fewest. Every plan runs all tests of these jobs.
 * Backend lint needs two parts everywhere: the whole backend in one process runs out of memory (8 GB).
 */
const SHARDS_PULL_REQUEST = { backend_e2e: 17, backend_unit: 5, backend_lint: 2, frontend_unit: 4 }
const SHARDS_MERGE_QUEUE = { backend_e2e: 6, backend_unit: 2, backend_lint: 2, frontend_unit: 2 }
const SHARDS_ELSEWHERE = { backend_e2e: 4, backend_unit: 2, backend_lint: 2, frontend_unit: 2 }

/** Playwright UI smoke shards: every UI test in the full run, golden-path tests plus changed specs on a PR. */
export const UI_SMOKE_QUEUE_SHARDS = 18
export const UI_SMOKE_SHARDS = 6
export const UI_SMOKE_PR_MIN_SHARDS = 3
export const UI_SMOKE_PR_MAX_SHARDS = 8
/** Measured test time of the @golden-* and @smoke selection (seconds, see apps/core-web/scripts/e2e-shard-weights.json). */
export const UI_SMOKE_PR_BASE_SECONDS = 920
/** Target test time per PR shard: 4 workers make it about 2 minutes. */
export const UI_SMOKE_PR_SECONDS_PER_SHARD = 450
/** Mean of the measured specs. Same value as in apps/core-web/scripts/run-e2e-sharded.mjs. */
const DEFAULT_SPEC_WEIGHT = 24

function isUiSmokeSpec(lowerPath) {
  return (
    lowerPath.startsWith('apps/core-web/e2e/') &&
    lowerPath.endsWith('.spec.ts') &&
    !lowerPath.startsWith('apps/core-web/e2e/visual/') &&
    !lowerPath.endsWith('.visual.spec.ts')
  )
}

function shardList(count) {
  return JSON.stringify(Array.from({ length: count }, (_, index) => index + 1))
}

/**
 * How the Playwright UI smoke job runs. Pull requests run the @golden-* and @smoke tests plus every UI spec the PR adds
 * or changes (`pr` mode); merge queue, main, and manual runs run the whole suite (`full`, 18 shards in the queue and 6 elsewhere).
 * Main skips the suite when the merge queue already passed the same commit; one job then only publishes the bundle baseline.
 * A PR gets 3 shards, and one more per 450 s of test time above that, up to 8.
 * Changed specs are a space-separated list relative to apps/core-web (`e2e/foo.spec.ts`); deleted ones are
 * dropped by the runner.
 *
 * @param {string} eventName
 * @param {string[]} changedPaths
 * @param {Record<string, number>} [fileWeights]  e2e-shard-weights.json (`e2e/foo.spec.ts` -> seconds)
 * @param {boolean} [queuePassed]  a merge queue run of this commit succeeded
 * @returns {{ ui_smoke_mode: 'pr' | 'full' | 'baseline', ui_smoke_shards: string, ui_smoke_changed_specs: string }}
 */
export function planUiSmoke(eventName, changedPaths, fileWeights = {}, queuePassed = false) {
  if (eventName === 'push' && queuePassed) {
    return { ui_smoke_mode: 'baseline', ui_smoke_shards: shardList(1), ui_smoke_changed_specs: '' }
  }
  if (eventName !== 'pull_request') {
    const shards = eventName === 'merge_group' ? UI_SMOKE_QUEUE_SHARDS : UI_SMOKE_SHARDS
    return { ui_smoke_mode: 'full', ui_smoke_shards: shardList(shards), ui_smoke_changed_specs: '' }
  }
  const specs = new Set()
  for (const rawPath of changedPaths) {
    const normalized = normalizeRepoPath(rawPath)
    if (normalized && isUiSmokeSpec(normalized.toLowerCase())) {
      specs.add(normalized.slice('apps/core-web/'.length))
    }
  }
  const changedSeconds = [...specs].reduce(
    (sum, spec) => sum + (typeof fileWeights[spec] === 'number' ? fileWeights[spec] : DEFAULT_SPEC_WEIGHT),
    0,
  )
  const shards = Math.min(
    UI_SMOKE_PR_MAX_SHARDS,
    Math.max(UI_SMOKE_PR_MIN_SHARDS, Math.ceil((UI_SMOKE_PR_BASE_SECONDS + changedSeconds) / UI_SMOKE_PR_SECONDS_PER_SHARD)),
  )
  return {
    ui_smoke_mode: 'pr',
    ui_smoke_shards: shardList(shards),
    ui_smoke_changed_specs: [...specs].sort().join(' '),
  }
}

/**
 * Matrix lists of the other sharded jobs. The two production images build side by side on a pull request and in one job elsewhere.
 *
 * @param {string} eventName
 * @returns {Record<string, string>}
 */
export function planShards(eventName) {
  const shards =
    { pull_request: SHARDS_PULL_REQUEST, merge_group: SHARDS_MERGE_QUEUE }[eventName] ?? SHARDS_ELSEWHERE
  return {
    ...Object.fromEntries(Object.entries(shards).map(([job, count]) => [`${job}_shards`, shardList(count)])),
    pdf_image_targets: JSON.stringify(eventName === 'pull_request' ? ['worker', 'api'] : ['worker api']),
  }
}

/**
 * The files a pull request changes, read from the merge commit that GitHub checks out: its first parent is the target branch.
 * That needs only two commits of history. Throws when HEAD is no merge commit, so that the job fails instead of skipping checks.
 */
export function listPullRequestPaths(repoRoot) {
  const git = (...args) => execFileSync('git', args, { cwd: repoRoot, stdio: ['ignore', 'pipe', 'inherit'] })
  git('rev-parse', '--verify', 'HEAD^2')
  return parseGitDiffNameOnlyZ(git('diff', '--name-only', '--no-renames', '-z', 'HEAD^1', 'HEAD'))
}

function readShardWeights(repoRoot) {
  try {
    return JSON.parse(readFileSync(path.join(repoRoot, 'apps/core-web/scripts/e2e-shard-weights.json'), 'utf8'))
  } catch {
    // Missing or broken weights only change the shard count: every changed spec then counts with the default.
    return {}
  }
}

function defaultRepoRoot() {
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
}

export function runCiPathFilterCli(env = process.env, deps = {}) {
  const eventName = env.GITHUB_EVENT_NAME ?? 'pull_request'
  let outputs
  let changedPaths = []
  const repoRoot = deps.repoRoot ?? defaultRepoRoot()

  if (eventName !== 'pull_request') {
    outputs = { ...ALL_TRUE_OUTPUTS }
  } else {
    changedPaths = deps.changedPaths ?? listPullRequestPaths(repoRoot)
    outputs = classifyChangedPaths(changedPaths)
  }

  const lines = Object.entries(outputs).map(([k, v]) => `${k}=${v ? 'true' : 'false'}`)
  const fileWeights = deps.fileWeights ?? readShardWeights(repoRoot)
  // A manual run can try out the shards of another event. It still runs every job.
  const shardPlan = env.CI_SHARD_PLAN || eventName
  const uiSmoke = planUiSmoke(shardPlan, changedPaths, fileWeights, env.CI_QUEUE_PASSED === 'true')
  const planLines = Object.entries({ ...uiSmoke, ...planShards(shardPlan) }).map(([k, v]) => `${k}=${v}`)
  if (env.GITHUB_OUTPUT) {
    appendFileSync(env.GITHUB_OUTPUT, `${[...lines, ...planLines].join('\n')}\n`, 'utf8')
  }
  console.log(`CI path filter (${eventName}): ${lines.join(', ')}`)
  console.log(`Shard plan (${shardPlan}): ${planLines.join(', ')}`)
  return outputs
}

const isMain =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))

if (isMain) {
  runCiPathFilterCli()
}
