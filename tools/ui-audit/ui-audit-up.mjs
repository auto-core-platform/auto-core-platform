#!/usr/bin/env node
/**
 * AUT-1233: start the local UI test mode with one command.
 * Postgres + DB + migrate/seed, core-api (NODE_ENV=test) and Vite with a signed test JWT.
 * Usage: npm run ui-audit:up -- [--role admin|tech|<email>] [--reset] [--db <name>]
 *        [--api-port <p>] [--web-port <p>] [--allow-partial-seed]
 */
import { spawn, spawnSync } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'

import {
  detectDatabaseClientStrategy,
  dropDatabaseIfExists,
  ensureDatabase,
  isWorktreesPostgresContainerRunning,
} from '../worktree/worktree-db.mjs'
import { WORKTREES_POSTGRES_CONTAINER } from '../worktree/worktree-lib.mjs'
import {
  assertLocalNonProduction,
  buildDatabaseEnv,
  buildTestTokenClaims,
  decideSeedAction,
  isApiBuildStale,
  parseUpArgv,
  LOCAL_ESTIMATE_APPROVAL_BASE_URL,
  readCloudbuildBackendFlags,
  readCloudbuildViteFeatureFlags,
  resolveDatabaseTarget,
  resolveRoleEmail,
  ROLE_START_PATHS,
  signHs256Jwt,
} from './ui-audit-lib.mjs'
import {
  apiRoot,
  ensureStateDir,
  isPortAvailable,
  readStateJson,
  repoRoot,
  runNpm,
  stateDir,
  stopRecordedProcesses,
  webRoot,
  writeStateJson,
} from './ui-audit-process.mjs'

const HELP = `Usage: npm run ui-audit:up -- [options]

Starts Postgres (if needed), the ui-audit database, core-api (NODE_ENV=test) and Vite
with a signed test JWT. No Firebase login is needed.

Options:
  --role <admin|tech|email>  User to sign in as (default: admin)
  --reset                    Drop and recreate the database (only names starting acp_ui_audit)
  --db <name>                Database name (default: acp_ui_audit)
  --api-port <port>          core-api port (default: 3385)
  --web-port <port>          Vite port (default: 5199)
  --allow-partial-seed       Continue when the seed aborts part-way (data may be incomplete)
  -h, --help                 Show this help

Stop everything with: npm run ui-audit:down`

const log = (message) => console.log(`[ui-audit] ${message}`)

function fail(message) {
  console.error(`[ui-audit] ERROR: ${message}`)
  process.exit(1)
}

/** Prefer `docker exec` into the worktrees container: it needs no psql and no shell quoting. */
function chooseDbStrategy(target) {
  const containerPort = Number(process.env.ACP_WORKTREE_PG_PORT ?? '5433')
  if (target.pgPort === containerPort && isWorktreesPostgresContainerRunning()) {
    return { client: 'docker-exec', containerName: WORKTREES_POSTGRES_CONTAINER }
  }
  if (!target.fromEnv) {
    log('Starting Postgres: docker compose -f docker-compose.worktrees.yml up -d')
    const up = spawnSync('docker', ['compose', '-f', 'docker-compose.worktrees.yml', 'up', '-d'], {
      cwd: repoRoot,
      stdio: 'inherit',
    })
    if (up.status === 0 && waitForContainerPostgres()) {
      return { client: 'docker-exec', containerName: WORKTREES_POSTGRES_CONTAINER }
    }
    throw new Error(
      'Postgres is not reachable. Start Docker and run: docker compose -f docker-compose.worktrees.yml up -d',
    )
  }
  return detectDatabaseClientStrategy()
}

function waitForContainerPostgres() {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const ready = spawnSync(
      'docker',
      ['exec', WORKTREES_POSTGRES_CONTAINER, 'pg_isready', '-U', 'postgres'],
      { stdio: 'ignore' },
    )
    if (ready.status === 0) return true
    spawnSync(process.execPath, ['-e', 'setTimeout(() => {}, 1000)'])
  }
  return false
}

/** Stable per checkout; TEST_JWT_SECRET is new on every run. */
function loadSecrets() {
  const previous = readStateJson('secrets.json') ?? {}
  const random = () => crypto.randomBytes(32).toString('base64url')
  const secrets = {
    SECRET_ENCRYPTION_KEY:
      previous.SECRET_ENCRYPTION_KEY ?? crypto.randomBytes(32).toString('base64'),
    CATALOG_HIT_HMAC_SECRET: previous.CATALOG_HIT_HMAC_SECRET ?? random(),
    BANK_RECONCILIATION_IBAN_HMAC_SECRET: previous.BANK_RECONCILIATION_IBAN_HMAC_SECRET ?? random(),
    SCOPE_CONTEXT_HMAC_SECRET: previous.SCOPE_CONTEXT_HMAC_SECRET ?? random(),
    TEST_JWT_SECRET: random(),
  }
  writeStateJson('secrets.json', secrets)
  return secrets
}

function hasNpmScript(packageJsonPath, name) {
  try {
    const pkg = JSON.parse(fs.readFileSync(packageJsonPath, 'utf8'))
    return Boolean(pkg.scripts?.[name])
  } catch {
    return false
  }
}

/** Runs prisma db seed and, when it exists, db:seed:ui-audit (AUT-1232). */
function seedDatabase(dbEnv) {
  log('Seeding: prisma db seed')
  const seed = runNpm(['exec', '--', 'prisma', 'db', 'seed'], { cwd: apiRoot, env: dbEnv })
  if (seed.status !== 0) {
    return { status: 'partial', failedStep: 'prisma db seed' }
  }
  const script = 'db:seed:ui-audit'
  const inRoot = hasNpmScript(path.join(repoRoot, 'package.json'), script)
  const inApi = hasNpmScript(path.join(apiRoot, 'package.json'), script)
  if (inRoot || inApi) {
    log(`Seeding: npm run ${script}`)
    const args = inRoot ? ['run', script] : ['run', script, '--workspace=core-api']
    const extra = runNpm(args, { cwd: repoRoot, env: dbEnv })
    if (extra.status !== 0) {
      return { status: 'partial', failedStep: script }
    }
  } else {
    log(`No ${script} script found; skipped.`)
  }
  return { status: 'complete' }
}

function partialSeedMessage(dbName, failedStep) {
  return (
    `The seed of database "${dbName}" stopped in "${failedStep}"; data before that step exists, ` +
    'later demo data is missing. Re-run with --allow-partial-seed to continue anyway, ' +
    'or fix the seed and re-run with --reset.'
  )
}

function newestMtimeMs(dir) {
  let newest = 0
  for (const entry of fs.readdirSync(dir, { withFileTypes: true, recursive: true })) {
    if (!entry.isFile()) continue
    const stat = fs.statSync(path.join(entry.parentPath, entry.name))
    if (stat.mtimeMs > newest) newest = stat.mtimeMs
  }
  return newest
}

const apiMainJs = path.join(apiRoot, 'dist', 'main.js')

function mtimeMsOrZero(file) {
  try {
    return fs.statSync(file).mtimeMs
  } catch {
    return 0
  }
}

function apiBuildIsStale() {
  const builtAtMs = Math.max(
    mtimeMsOrZero(apiMainJs),
    readStateJson('api-build.json')?.startedAtMs ?? 0,
  )
  const sourcesNewestMs = Math.max(
    newestMtimeMs(path.join(apiRoot, 'src')),
    mtimeMsOrZero(path.join(apiRoot, 'prisma', 'schema.prisma')),
  )
  return isApiBuildStale({ distEntryExists: fs.existsSync(apiMainJs), builtAtMs, sourcesNewestMs })
}

/** The seed creates users; a database with users counts as seeded. */
async function databaseHasSeedData(databaseUrl) {
  const pg = createRequire(path.join(apiRoot, 'package.json'))('pg')
  const client = new pg.Client({ connectionString: databaseUrl })
  await client.connect()
  try {
    const result = await client.query('SELECT EXISTS (SELECT 1 FROM users) AS seeded')
    return result.rows[0]?.seeded === true
  } finally {
    await client.end()
  }
}

async function lookupFirebaseUid(databaseUrl, email) {
  // pg is a core-api dependency; resolve it from there instead of declaring it twice.
  const pg = createRequire(path.join(apiRoot, 'package.json'))('pg')
  const client = new pg.Client({ connectionString: databaseUrl })
  await client.connect()
  try {
    const result = await client.query(
      'SELECT id, firebase_uid FROM users WHERE lower(email) = lower($1)',
      [email],
    )
    const row = result.rows[0]
    if (!row) {
      throw new Error(`No user with e-mail ${email} in the database. Is the seed complete?`)
    }
    // Without a firebase_uid the API links the verified e-mail to this sub on first request.
    return row.firebase_uid ?? `ui-audit-${row.id}`
  } finally {
    await client.end()
  }
}

function spawnBackground(name, args, cwd, env) {
  const logPath = path.join(stateDir, `${name}.log`)
  const out = fs.openSync(logPath, 'w')
  const child = spawn(process.execPath, args, {
    cwd,
    env: { ...process.env, ...env },
    detached: true,
    stdio: ['ignore', out, out],
    windowsHide: true,
  })
  child.unref()
  fs.closeSync(out)
  return { pid: child.pid, logPath }
}

async function waitForUrl(url, timeoutMs) {
  const started = Date.now()
  while (Date.now() - started < timeoutMs) {
    try {
      const response = await fetch(url)
      if (response.ok) return true
    } catch {
      // still booting
    }
    await new Promise((resolve) => setTimeout(resolve, 500))
  }
  return false
}

async function assertPortsAvailable(ports) {
  for (const port of ports) {
    if (!(await isPortAvailable(port))) {
      throw new Error(`Port ${port} is in use. Free it or pass --api-port/--web-port.`)
    }
  }
}

/** Creates (or resets) the database, migrates it and seeds a new one. Returns the seed state. */
async function prepareDatabase(args, target, dbEnv) {
  const dbConfig = {
    pgHost: target.pgHost,
    pgPort: target.pgPort,
    pgUser: target.pgUser,
    pgPassword: target.pgPassword,
  }
  const strategy = chooseDbStrategy(target)
  const dbStateFile = `db-${target.dbName}.json`
  if (args.reset) {
    log(`Dropping database ${target.dbName} (--reset)`)
    dropDatabaseIfExists(dbConfig, target.dbName, { strategy })
    fs.rmSync(path.join(stateDir, dbStateFile), { force: true })
  }
  const { created } = ensureDatabase(dbConfig, target.dbName, { strategy })
  log(`Database ${target.dbName} on ${target.pgHost}:${target.pgPort} (${created ? 'created' : 'existing'})`)

  // npm ci does not generate the client; Node would otherwise resolve a stale one from a parent checkout.
  log('Generating Prisma client: prisma generate')
  if (runNpm(['exec', '--', 'prisma', 'generate'], { cwd: apiRoot, env: dbEnv }).status !== 0) {
    throw new Error('prisma generate failed (see output above).')
  }

  log('Applying migrations: prisma migrate deploy')
  if (runNpm(['exec', '--', 'prisma', 'migrate', 'deploy'], { cwd: apiRoot, env: dbEnv }).status !== 0) {
    throw new Error('prisma migrate deploy failed (see output above).')
  }

  let seedState = readStateJson(dbStateFile)
  const action = decideSeedAction({
    created,
    hasStateFile: Boolean(seedState),
    hasSeedData: await databaseHasSeedData(target.databaseUrl),
  })
  if (action === 'adopt') {
    log(`Database ${target.dbName} already holds seed data; not seeding again.`)
    seedState = { status: 'complete', at: new Date().toISOString() }
    writeStateJson(dbStateFile, seedState)
  } else if (action === 'seed') {
    seedState = { ...seedDatabase(dbEnv), at: new Date().toISOString() }
    writeStateJson(dbStateFile, seedState)
  }
  if (seedState.status === 'partial') {
    const message = partialSeedMessage(target.dbName, seedState.failedStep)
    if (!args.allowPartialSeed) throw new Error(message)
    log(`WARNING: ${message} Continuing (--allow-partial-seed).`)
  }
  return seedState
}

function ensureApiBuild() {
  if (!apiBuildIsStale()) {
    log('core-api dist is up to date; skipping build.')
    return
  }
  log('Building core-api (dist is missing or older than src)')
  // Stamp the start time: a no-op incremental build does not touch the build info file.
  const startedAtMs = Date.now()
  if (runNpm(['run', 'build', '--workspace=core-api'], { cwd: repoRoot }).status !== 0) {
    throw new Error('core-api build failed (see output above).')
  }
  writeStateJson('api-build.json', { startedAtMs })
}

function resolveViteBin() {
  const vitePackage = createRequire(path.join(webRoot, 'package.json')).resolve('vite/package.json')
  return path.join(path.dirname(vitePackage), 'bin', 'vite.js')
}

/**
 * Local storage for PDFs (in-memory, NODE_ENV=test only) and import uploads (temp dir), so
 * Drucken/PDF and the import wizard work without a GCS bucket (AUT-1354).
 */
const LOCAL_STORAGE_ENV = {
  E2E_FULLSTACK_IN_MEMORY_PDF: 'true',
  IMPORT_UPLOAD_STORAGE: 'local',
  // In-memory Firebase Admin (invites work without credentials); core-api honours it only with NODE_ENV=test.
  FIREBASE_ADMIN_STUB: 'true',
}

/**
 * Production backend switches for core-api. A value already set in the caller's environment
 * wins (e.g. `INVOICE_BRANDING_WRITER_ENABLED=false npm run ui-audit:up`).
 */
function resolveBackendFlags(cloudbuildYaml) {
  const flags = readCloudbuildBackendFlags(cloudbuildYaml)
  if (flags.CUSTOMER_ESTIMATE_SEND_ENABLED === 'true') {
    flags.ESTIMATE_APPROVAL_BASE_URL = LOCAL_ESTIMATE_APPROVAL_BASE_URL
  }
  return Object.fromEntries(Object.entries(flags).filter(([key]) => process.env[key] === undefined))
}

/** Starts core-api and Vite in the background and waits until both answer. */
async function startServers(args, apiEnv, token) {
  const apiUrl = `http://127.0.0.1:${args.apiPort}`
  const webUrl = `http://127.0.0.1:${args.webPort}`
  const viteBin = resolveViteBin()
  const cloudbuildYaml = fs.readFileSync(path.join(repoRoot, 'cloudbuild.yaml'), 'utf8')
  const featureFlags = readCloudbuildViteFeatureFlags(cloudbuildYaml)
  const backendFlags = resolveBackendFlags(cloudbuildYaml)
  const api = spawnBackground('core-api', [apiMainJs], apiRoot, {
    ...backendFlags,
    ...apiEnv,
    PORT: String(args.apiPort),
    FRONTEND_URL: webUrl,
  })
  const web = spawnBackground(
    'core-web',
    // --bypass-lock: this server has its own port and may run next to `npm run dev`.
    [viteBin, '--host', '127.0.0.1', '--port', String(args.webPort), '--strictPort', '--bypass-lock'],
    webRoot,
    { ...featureFlags, VITE_E2E_TEST_TOKEN: token, VITE_API_PROXY_TARGET: apiUrl },
  )
  writeStateJson('pids.json', {
    apiPid: api.pid,
    webPid: web.pid,
    apiScript: apiMainJs,
    webScript: viteBin,
    apiPort: args.apiPort,
    webPort: args.webPort,
    role: args.role,
  })

  log('Waiting for core-api and Vite ...')
  const apiReady = await waitForUrl(`${apiUrl}/api/health`, 120_000)
  const webReady = apiReady && (await waitForUrl(webUrl, 60_000))
  if (!webReady) {
    await stopRecordedProcesses()
    const failed = apiReady ? web : api
    throw new Error(`${apiReady ? 'Vite' : 'core-api'} did not become ready. See ${failed.logPath}`)
  }
  return { apiUrl, webUrl, featureFlags, backendFlags, logs: [api.logPath, web.logPath] }
}

function printSummary({ args, email, startedAt, tokenFile, servers, seedState }) {
  const startPath = ROLE_START_PATHS[args.role] ?? '/'
  const seconds = ((Date.now() - startedAt) / 1000).toFixed(1)
  const flags = Object.entries({ ...LOCAL_STORAGE_ENV, ...servers.backendFlags, ...servers.featureFlags }).map(([key, value]) => `${key}=${value}`)
  const seed =
    seedState.status === 'partial' ? `partial (stopped in ${seedState.failedStep})` : seedState.status
  console.log(`
[ui-audit] Ready in ${seconds}s
  Web:        ${servers.webUrl}${startPath}
  API:        ${servers.apiUrl}  (health: ${servers.apiUrl}/api/health)
  Role:       ${args.role} (${email})
  Token file: ${tokenFile}
  Logs:       ${servers.logs.join('\n              ')}
  Flags:      ${flags.join(', ') || '(none)'}
  Seed:       ${seed}
Stop with: npm run ui-audit:down`)
}

async function main() {
  const startedAt = Date.now()
  const args = parseUpArgv(process.argv.slice(2))
  if (args.help) {
    console.log(HELP)
    return
  }

  const target = resolveDatabaseTarget({ db: args.db, env: process.env })
  assertLocalNonProduction({ nodeEnv: process.env.NODE_ENV, databaseUrl: target.databaseUrl })
  const email = resolveRoleEmail(args.role)

  const previous = await stopRecordedProcesses()
  if (previous.stopped.length > 0) log('Stopped the previous ui-audit run.')
  await assertPortsAvailable([args.apiPort, args.webPort])

  ensureStateDir()
  const { TEST_JWT_SECRET, ...stableSecrets } = loadSecrets()
  const dbEnv = { ...buildDatabaseEnv(target.databaseUrl), NODE_ENV: 'test', ...stableSecrets }
  const seedState = await prepareDatabase(args, target, dbEnv)
  ensureApiBuild()

  const sub = await lookupFirebaseUid(target.databaseUrl, email)
  const token = signHs256Jwt(buildTestTokenClaims({ sub, email }), TEST_JWT_SECRET)
  const tokenFile = path.join(stateDir, 'token.jwt')
  fs.writeFileSync(tokenFile, `${token}\n`, { encoding: 'utf8', mode: 0o600 })

  const servers = await startServers(args, { ...LOCAL_STORAGE_ENV, ...dbEnv, TEST_JWT_SECRET }, token)
  printSummary({ args, email, startedAt, tokenFile, servers, seedState })
}

main().catch((error) => fail(error instanceof Error ? error.message : String(error)))
