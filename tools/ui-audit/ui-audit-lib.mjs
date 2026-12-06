import crypto from 'node:crypto'
import { parseArgs } from 'node:util'

import { buildPostgresUrl } from '../worktree/worktree-lib.mjs'

export const DEFAULT_DB_NAME = 'acp_ui_audit'
/** `--reset` drops only databases whose name starts with this prefix. */
export const RESET_DB_PREFIX = 'acp_ui_audit'
export const DEFAULT_API_PORT = 3385
export const DEFAULT_WEB_PORT = 5199

/** Seed users from `apps/core-api/src/prisma/fixtures/demo-users.fixture.ts`. */
export const ROLE_EMAILS = {
  admin: 'testauto@auto.core.at',
  tech: 'tablet-mechanic@auto.core.at',
}

/** First screen worth opening per role shortcut. */
export const ROLE_START_PATHS = {
  admin: '/agent/supervision',
  tech: '/mechanic/queue',
}

const UP_OPTIONS = {
  help: { type: 'boolean', short: 'h', default: false },
  role: { type: 'string', default: 'admin' },
  reset: { type: 'boolean', default: false },
  'allow-partial-seed': { type: 'boolean', default: false },
  db: { type: 'string', default: DEFAULT_DB_NAME },
  'api-port': { type: 'string', default: String(DEFAULT_API_PORT) },
  'web-port': { type: 'string', default: String(DEFAULT_WEB_PORT) },
}

function parsePort(flag, raw) {
  const port = Number(raw)
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`${flag} must be a port number between 1 and 65535`)
  }
  return port
}

/**
 * @param {string[]} argv
 */
export function parseUpArgv(argv) {
  const { values } = parseArgs({ args: argv, options: UP_OPTIONS, strict: true })
  if (!/^[a-z][a-z0-9_]{0,62}$/.test(values.db)) {
    throw new Error('--db must be a lowercase Postgres identifier (a-z, 0-9, _)')
  }
  if (values.reset && !values.db.startsWith(RESET_DB_PREFIX)) {
    throw new Error(
      `--reset only works for databases named "${RESET_DB_PREFIX}*" (got "${values.db}"); nothing was dropped.`,
    )
  }
  return {
    help: values.help,
    role: values.role,
    reset: values.reset,
    allowPartialSeed: values['allow-partial-seed'],
    db: values.db,
    apiPort: parsePort('--api-port', values['api-port']),
    webPort: parsePort('--web-port', values['web-port']),
  }
}

/**
 * Seed decision based on the database content, not only on the gitignored status file.
 * @param {{ created: boolean, hasStateFile: boolean, hasSeedData: boolean }} input
 * @returns {'keep' | 'adopt' | 'seed'} keep: trust the status file; adopt: seeded DB without
 *   status file, record it as complete; seed: run the seed
 */
export function decideSeedAction({ created, hasStateFile, hasSeedData }) {
  if (hasStateFile && !created) return 'keep'
  return hasSeedData ? 'adopt' : 'seed'
}

/**
 * @param {string} role `admin`, `tech` or a seed user's e-mail address
 */
export function resolveRoleEmail(role) {
  if (Object.prototype.hasOwnProperty.call(ROLE_EMAILS, role)) {
    return ROLE_EMAILS[role]
  }
  if (/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(role)) {
    return role.toLowerCase()
  }
  throw new Error('--role must be admin, tech or a seed user e-mail address')
}

/**
 * Reads the `_VITE_FEATURE_*` substitutions that the production build sets.
 * @param {string} yamlText content of `cloudbuild.yaml`
 * @returns {Record<string, string>} env vars without the leading underscore
 */
export function readCloudbuildViteFeatureFlags(yamlText) {
  /** @type {Record<string, string>} */
  const flags = {}
  let inSubstitutions = false
  for (const line of yamlText.split(/\r?\n/)) {
    if (/^\S/.test(line)) {
      inSubstitutions = /^substitutions:\s*$/.test(line)
      continue
    }
    if (!inSubstitutions) continue
    const match = line.match(/^ {2}_(VITE_FEATURE_[A-Z0-9_]+):\s*(.*)$/)
    if (!match) continue
    const raw = match[2].replace(/\s+#.*$/, '').trim()
    flags[match[1]] = raw.replace(/^(["'])(.*)\1$/, '$2')
  }
  return flags
}

/** Backend switches that are safe locally (no secrets, no cloud resources). */
export const BACKEND_FLAG_ALLOWLIST = [
  'INVOICE_BRANDING_WRITER_ENABLED',
  'ACCOUNTING_EXPORT_RZL_SERIALIZER_ENABLED',
  'CUSTOMER_ESTIMATE_SEND_ENABLED',
]

/** core-api rejects a non-https value; the local mode never sends links to production. */
export const LOCAL_ESTIMATE_APPROVAL_BASE_URL = 'https://kva.local.test'

/**
 * Reads the allowlisted `*_ENABLED=true` backend switches that `cloudbuild.yaml` passes to
 * core-api via `--set-env-vars` (literal `true` or a `${_SUBSTITUTION}` that resolves to it).
 * @param {string} yamlText content of `cloudbuild.yaml`
 * @returns {Record<string, string>}
 */
export function readCloudbuildBackendFlags(yamlText) {
  const text = yamlText.replace(/\r\n/g, '\n')
  const substitutions = readSubstitutions(text)
  /** @type {Record<string, string>} */
  const flags = {}
  for (const [, list] of text.matchAll(/--set-env-vars\s+"([^"]*)"/g)) {
    for (const entry of list.split(',')) {
      const [key, value] = resolveEnvEntry(entry, substitutions)
      if (BACKEND_FLAG_ALLOWLIST.includes(key) && value === 'true') flags[key] = value
    }
  }
  return flags
}

/** @returns {Record<string, string>} all top-level `substitutions` (names keep the underscore) */
function readSubstitutions(text) {
  /** @type {Record<string, string>} */
  const substitutions = {}
  let inBlock = false
  for (const line of text.split('\n')) {
    if (/^\S/.test(line)) inBlock = /^substitutions:\s*$/.test(line)
    const match = inBlock ? line.match(/^ {2}(_[A-Z0-9_]+):\s*(.*)$/) : null
    if (match) {
      substitutions[match[1]] = match[2].replace(/\s+#.*$/, '').trim().replace(/^(["'])(.*)\1$/, '$2')
    }
  }
  return substitutions
}

/** @returns {[string, string]} key and value of `KEY=value`, a `${_SUB}` value resolved */
function resolveEnvEntry(entry, substitutions) {
  const eq = entry.indexOf('=')
  if (eq < 0) return ['', '']
  const rawValue = entry.slice(eq + 1).trim()
  const ref = rawValue.match(/^\$\{(_[A-Z0-9_]+)\}$/)
  return [entry.slice(0, eq).trim(), ref ? (substitutions[ref[1]] ?? '') : rawValue]
}

/**
 * @param {Record<string, unknown>} payload
 * @param {string} secret at least 32 characters (same rule as TEST_JWT_SECRET)
 */
export function signHs256Jwt(payload, secret) {
  if (typeof secret !== 'string' || secret.length < 32) {
    throw new Error('JWT secret must have at least 32 characters')
  }
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url')
  const unsigned = `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode(payload)}`
  const signature = crypto.createHmac('sha256', secret).update(unsigned).digest('base64url')
  return `${unsigned}.${signature}`
}

/**
 * Claims accepted by `AuthService.verifyTestToken` when the API runs with NODE_ENV=test.
 * @param {{ sub: string, email: string, nowSeconds?: number, ttlSeconds?: number }} input
 */
export function buildTestTokenClaims(input) {
  const now = input.nowSeconds ?? Math.floor(Date.now() / 1000)
  return {
    sub: input.sub,
    email: input.email,
    iss: 'local-test-fixture',
    emailVerified: true,
    auth_time: now,
    iat: now,
    exp: now + (input.ttlSeconds ?? 24 * 60 * 60),
  }
}

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1'])

/**
 * Local test mode only: never against production settings or a remote database.
 * @param {{ nodeEnv: string | undefined, databaseUrl: string }} input
 */
export function assertLocalNonProduction(input) {
  if (input.nodeEnv === 'production') {
    throw new Error('ui-audit refuses to run with NODE_ENV=production.')
  }
  let host
  try {
    host = new URL(input.databaseUrl).hostname
  } catch {
    throw new Error('ui-audit could not parse DATABASE_URL.')
  }
  if (!LOCAL_HOSTS.has(host)) {
    throw new Error(
      `ui-audit only runs against a database on localhost/127.0.0.1 (got host "${host}").`,
    )
  }
}

/**
 * Server and credentials come from DATABASE_URL when set (else the worktrees Postgres
 * container); the database name is always the ui-audit one, so --reset never drops
 * the developer's own database.
 * @param {{ db: string, env: Record<string, string | undefined> }} input
 */
export function resolveDatabaseTarget(input) {
  const { env } = input
  const fromEnv = Boolean(env.DATABASE_URL)
  let pgHost = env.ACP_WORKTREE_PG_HOST ?? '127.0.0.1'
  let pgPort = Number(env.ACP_WORKTREE_PG_PORT ?? '5433')
  let pgUser = env.ACP_WORKTREE_PG_USER ?? 'postgres'
  let pgPassword = env.ACP_WORKTREE_PG_PASSWORD ?? 'postgres'
  if (fromEnv) {
    const url = new URL(env.DATABASE_URL)
    pgHost = url.hostname
    pgPort = Number(url.port || '5432')
    pgUser = decodeURIComponent(url.username || 'postgres')
    pgPassword = decodeURIComponent(url.password)
  }
  return {
    fromEnv,
    dbName: input.db,
    pgHost,
    pgPort,
    pgUser,
    pgPassword,
    databaseUrl: buildPostgresUrl({
      host: pgHost,
      port: pgPort,
      user: pgUser,
      password: pgPassword,
      database: input.db,
    }),
  }
}

/**
 * core-api prefers DATABASE_URL_POOLED (resolveRuntimeDatabaseUrl) and dotenv never overrides
 * keys that are already set, so both must point at the checked local ui-audit database.
 * @param {string} databaseUrl
 */
export function buildDatabaseEnv(databaseUrl) {
  return { DATABASE_URL: databaseUrl, DATABASE_URL_POOLED: databaseUrl }
}

/**
 * `builtAtMs` is the newest of the incremental build info and our own build stamp: incremental
 * tsc re-emits only changed files, so dist/main.js alone says nothing about freshness.
 * @param {{ distEntryExists: boolean, builtAtMs: number, sourcesNewestMs: number }} input
 */
export function isApiBuildStale(input) {
  return !input.distEntryExists || input.sourcesNewestMs > input.builtAtMs
}

/**
 * True when a process command line runs the given script, so a reused PID is never killed.
 * @param {string | null | undefined} commandLine
 * @param {string | undefined} scriptPath absolute path recorded at start
 * @param {NodeJS.Platform} platform
 */
export function commandLineRunsScript(commandLine, scriptPath, platform) {
  if (!commandLine || !scriptPath) return false
  if (platform === 'win32') {
    return commandLine.toLowerCase().includes(scriptPath.toLowerCase())
  }
  return commandLine.includes(scriptPath)
}

/**
 * Messages and exit code for `ui-audit:down`. A port that is still busy is only an error when
 * ui-audit stopped something; when nothing of ours ran, an unrelated process holds the port.
 * @param {{ stopped: number[], skipped: number[], busyPorts: number[] }} result
 * @returns {{ exitCode: 0 | 1, messages: { level: 'info' | 'error', text: string }[] }}
 */
export function describeDownResult({ stopped, skipped, busyPorts }) {
  /** @type {{ level: 'info' | 'error', text: string }[]} */
  const messages = []
  if (skipped.length > 0) {
    messages.push({
      level: 'info',
      text: `Left PIDs ${skipped.join(', ')} alone: they no longer run ui-audit (already stopped or reused).`,
    })
  }
  messages.push({
    level: 'info',
    text:
      stopped.length === 0
        ? 'Nothing to stop (no running ui-audit processes recorded).'
        : `Stopped process trees ${stopped.join(', ')}.`,
  })
  if (busyPorts.length === 0) return { exitCode: 0, messages }
  if (stopped.length === 0) {
    messages.push({
      level: 'info',
      text: `Ports ${busyPorts.join(', ')} are in use by another process (not started by ui-audit); left alone.`,
    })
    return { exitCode: 0, messages }
  }
  messages.push({ level: 'error', text: `ports still in use: ${busyPorts.join(', ')}` })
  return { exitCode: 1, messages }
}
