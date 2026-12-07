import { appendFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { normalizeRepoPath } from './codeowners-match-lib.mjs'
import { listChangedPathsAgainstBase } from './risk-from-paths.mjs'

export const ALL_TRUE_OUTPUTS = Object.freeze({
  backend: true,
  frontend: true,
  docker: true,
  infra: true,
  api_contract_code: true,
})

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
  '.github/workflows/docs-links.yaml',
  '.github/workflows/pr-body.yaml',
  '.github/workflows/pr-hints.yaml',
  '.github/workflows/pilot-name-guard.yaml',
  '.github/workflows/gate-override.yaml',
  'tools/docs-i18n-pages.mjs',
  'tools/patch-docs-json-i18n.mjs',
  'tools/verify-mintignore.mjs',
])

const DOCS_AND_AUXILIARY_SCRIPT_PREFIXES = [
  '.github/scripts/adr-links.',
  '.github/scripts/docs-check',
  '.github/scripts/migration-overlap-check',
  '.github/scripts/pilot-name-guard',
  '.github/scripts/risk-from-paths',
  '.github/scripts/ui-screenshots-check',
  '.github/scripts/verify-gate-override',
  '.github/scripts/check-codeowners-coverage',
  '.github/scripts/codeowners-',
  '.github/scripts/check-firebase-duplicates',
  '.github/scripts/bug-regression-at-base',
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
  'tools/i18n-check',
  'tools/verify-build-chunks',
  'tools/check-interaction-baselines',
  'tools/interaction-baselines',
  '.github/scripts/run-ui-smoke',
  '.github/workflows/ui-visual.yaml',
  'firebase.json',
  '.firebaserc',
]

const SHARED_CODE_PREFIXES = [
  'tools/error-code',
  'tools/error-canonical-en.mjs',
  'tools/error-de-',
  'tools/error-message-',
  'tools/generate-public-error-registry',
  'tools/public-error-registry',
  'tools/sync-error-de-translations',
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

/**
 * Classifies changed repo-relative paths into CI domain booleans.
 * Fails closed: empty lists or unrecognized files enable all relevant checks.
 *
 * @param {string[]} paths
 * @returns {{ backend: boolean, frontend: boolean, docker: boolean, infra: boolean, api_contract_code: boolean }}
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
  }

  for (const rawPath of paths) {
    const normalized = normalizeRepoPath(rawPath)
    if (!normalized) continue
    const lower = normalized.toLowerCase()

    if (lower.startsWith('infra/')) {
      out.infra = true
      continue
    }

    if (lower === '.dockerignore') {
      out.docker = true
      continue
    }

    if (matchesAny(lower, BACKEND_EXACT_OR_PREFIX)) {
      out.backend = true
      out.docker = true
      out.api_contract_code = true
      continue
    }

    if (matchesAny(lower, FRONTEND_EXACT_OR_PREFIX)) {
      out.frontend = true
      out.api_contract_code = true
      continue
    }

    if (matchesAny(lower, SHARED_CODE_PREFIXES)) {
      out.backend = true
      out.frontend = true
      out.api_contract_code = true
      continue
    }

    if (isPureDocsOrAuxiliary(lower)) {
      continue
    }

    if (matchesAny(lower, SHARED_ROOT_WITHOUT_INFRA)) {
      out.backend = true
      out.frontend = true
      out.docker = true
      out.api_contract_code = true
      continue
    }

    // Fail closed for build.yaml, .github/actions/*, ci-path-filter*, or unknown root files.
    out.backend = true
    out.frontend = true
    out.docker = true
    out.infra = true
    out.api_contract_code = true
  }

  return out
}

function defaultRepoRoot() {
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
}

export function runCiPathFilterCli(env = process.env, deps = {}) {
  const eventName = env.GITHUB_EVENT_NAME ?? 'pull_request'
  let outputs

  if (eventName !== 'pull_request') {
    outputs = { ...ALL_TRUE_OUTPUTS }
  } else {
    const repoRoot = deps.repoRoot ?? defaultRepoRoot()
    const baseRef = env.BASE_REF || 'main'
    const changedPaths = deps.changedPaths ?? listChangedPathsAgainstBase(repoRoot, baseRef)
    outputs = classifyChangedPaths(changedPaths)
  }

  const lines = Object.entries(outputs).map(([k, v]) => `${k}=${v ? 'true' : 'false'}`)
  if (env.GITHUB_OUTPUT) {
    appendFileSync(env.GITHUB_OUTPUT, `${lines.join('\n')}\n`, 'utf8')
  }
  console.log(`CI path filter (${eventName}): ${lines.join(', ')}`)
  return outputs
}

const isMain =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))

if (isMain) {
  runCiPathFilterCli()
}
