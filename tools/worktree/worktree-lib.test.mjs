import fs from 'node:fs'
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import path from 'node:path'

import {
  allocatePortPair,
  basePortPairFromSeed,
  buildPostgresUrl,
  chooseDatabaseClientStrategy,
  databaseNameFromSlug,
  hashSeed,
  isProtectedPrimaryBranch,
  parseEnvContent,
  redactEnvPreview,
  resolveLocalBootSecrets,
  rewriteEnvContent,
  sanitizeWorktreeDirectoryName,
  WORKTREES_POSTGRES_CONTAINER,
} from './worktree-lib.mjs'
import { detectDatabaseClientStrategy, ensureDatabase } from './worktree-db.mjs'
import { parseNewArgv, parseRemoveArgv, parseSetupArgv } from './worktree-cli-parse.mjs'
import {
  branchHasUnpushedCommits,
  parseWorktreeListPorcelain,
  resolveWorktreeTargetPath,
} from './worktree-git-lib.mjs'
import { createDockerExecCommandRunner } from './worktree-test-helpers.mjs'
import {
  planNewWorktree,
  resolveDatabaseUrl,
  resolvePortPair,
  resolveSeedName,
} from './worktree-setup-plan.mjs'
import { postgresConfigFromEnv } from './worktree-metadata.mjs'
import { runWorktreeNew } from './worktree-commands.mjs'

describe('worktree-lib port allocation', () => {
  it('derives stable base ports from seed', () => {
    const a = basePortPairFromSeed('/worktrees/agent-a')
    const b = basePortPairFromSeed('/worktrees/agent-a')
    const c = basePortPairFromSeed('/worktrees/agent-b')
    assert.deepEqual(a, b)
    assert.notEqual(a.apiPort, c.apiPort)
    assert.equal(a.apiPort % 2, 1)
    assert.equal(a.webPort % 2, 0)
  })

  it('hashSeed is stable', () => {
    assert.equal(hashSeed('foo'), hashSeed('foo'))
    assert.notEqual(hashSeed('foo'), hashSeed('bar'))
  })

  it('allocatePortPair probes when defaults are taken', async () => {
    const blocked = new Set([basePortPairFromSeed('blocked').apiPort])
    const pair = await allocatePortPair({
      seed: 'blocked',
      maxAttempts: 5,
      isFree: async (port) => !blocked.has(port),
    })
    assert.notEqual(pair.apiPort, basePortPairFromSeed('blocked').apiPort)
    assert.ok(pair.webPort > 5173)
  })
})

describe('worktree-lib env rewriting', () => {
  it('preserves comments and unrelated keys', () => {
    const input = `# header
PORT=3000
LOG_LEVEL=info
DATABASE_URL=postgresql://old
`
    const out = rewriteEnvContent(input, {
      PORT: '3011',
      DATABASE_URL: 'postgresql://new',
      VITE_API_PROXY_TARGET: 'http://127.0.0.1:3011',
    })
    assert.match(out, /^# header/m)
    assert.match(out, /LOG_LEVEL=info/)
    assert.match(out, /PORT=3011/)
    assert.match(out, /DATABASE_URL=postgresql:\/\/new/)
    assert.match(out, /VITE_API_PROXY_TARGET=http:\/\/127\.0\.0\.1:3011/)
  })

  it('parseEnvContent keeps blank lines', () => {
    const lines = parseEnvContent('A=1\n\n# c\nB=2')
    assert.equal(lines.filter((l) => l.type === 'blank').length, 1)
    assert.equal(lines.filter((l) => l.type === 'entry').length, 2)
  })

  it('redactEnvPreview never exposes secret values', () => {
    const preview = redactEnvPreview({
      PORT: '3011',
      SECRET_ENCRYPTION_KEY: 'super-secret-base64',
      DATABASE_URL: 'postgresql://postgres:postgres@localhost:5433/acp_x',
    })
    assert.equal(preview.PORT, '3011')
    assert.equal(preview.SECRET_ENCRYPTION_KEY, '(set, redacted)')
    assert.equal(preview.DATABASE_URL, '(set, redacted)')
    assert.ok(!JSON.stringify(preview).includes('super-secret'))
    assert.ok(!JSON.stringify(preview).includes('postgres:postgres'))
  })
})

describe('worktree-lib local boot secrets', () => {
  const gen = {
    SECRET_ENCRYPTION_KEY: () => 'gen-a',
    CATALOG_HIT_HMAC_SECRET: () => 'gen-b',
    BANK_RECONCILIATION_IBAN_HMAC_SECRET: () => 'gen-c',
  }

  it('keeps values already set in the worktree .env on a second run', () => {
    const existing = 'SECRET_ENCRYPTION_KEY=manual-a\nCATALOG_HIT_HMAC_SECRET=manual-b\n'
    const template = 'SECRET_ENCRYPTION_KEY=\nCATALOG_HIT_HMAC_SECRET=\n'
    const first = resolveLocalBootSecrets(existing, template, gen)
    assert.deepEqual(first.overrides, {
      SECRET_ENCRYPTION_KEY: 'manual-a',
      CATALOG_HIT_HMAC_SECRET: 'manual-b',
      BANK_RECONCILIATION_IBAN_HMAC_SECRET: 'gen-c',
    })
    assert.deepEqual(first.generatedKeys, ['BANK_RECONCILIATION_IBAN_HMAC_SECRET'])
    const withBank = resolveLocalBootSecrets(
      `${existing}BANK_RECONCILIATION_IBAN_HMAC_SECRET=manual-c\n`,
      template,
      gen,
    )
    assert.equal(withBank.overrides.BANK_RECONCILIATION_IBAN_HMAC_SECRET, 'manual-c')
    assert.deepEqual(withBank.generatedKeys, [])
    const out = rewriteEnvContent(template, first.overrides)
    assert.match(out, /SECRET_ENCRYPTION_KEY=manual-a/)
    assert.match(out, /CATALOG_HIT_HMAC_SECRET=manual-b/)
  })

  it('falls back to template values, then generates and reports missing ones', () => {
    const fromTemplate = resolveLocalBootSecrets(null, 'SECRET_ENCRYPTION_KEY=tpl\nCATALOG_HIT_HMAC_SECRET=\n', gen)
    assert.equal(fromTemplate.overrides.SECRET_ENCRYPTION_KEY, 'tpl')
    assert.equal(fromTemplate.overrides.CATALOG_HIT_HMAC_SECRET, 'gen-b')
    assert.deepEqual(fromTemplate.generatedKeys, [
      'CATALOG_HIT_HMAC_SECRET',
      'BANK_RECONCILIATION_IBAN_HMAC_SECRET',
    ])
  })

  it('fills every boot-required secret of .env.example in a fresh worktree', () => {
    const example = fs.readFileSync(
      new URL('../../apps/core-api/.env.example', import.meta.url),
      'utf8',
    )
    const required = []
    let requiredComment = false
    for (const line of example.split(/\r?\n/)) {
      if (line.startsWith('#')) {
        requiredComment = requiredComment || /^# Required at boot/.test(line)
        continue
      }
      const match = line.match(/^([A-Z0-9_]+)=$/)
      if (match && requiredComment && match[1] !== 'DATABASE_URL') required.push(match[1])
      requiredComment = false
    }
    assert.ok(required.includes('BANK_RECONCILIATION_IBAN_HMAC_SECRET'))
    const { overrides } = resolveLocalBootSecrets(null, example)
    const parsed = Object.fromEntries(
      parseEnvContent(rewriteEnvContent(example, overrides))
        .filter((l) => l.type === 'entry')
        .map((l) => [l.key, l.value]),
    )
    for (const key of required) {
      assert.ok(parsed[key], `${key} must be filled`)
    }
  })

  it('default generator yields a base64 32-byte encryption key', () => {
    const { overrides } = resolveLocalBootSecrets(null, '')
    assert.equal(Buffer.from(overrides.SECRET_ENCRYPTION_KEY, 'base64').length, 32)
    assert.ok(overrides.CATALOG_HIT_HMAC_SECRET.length >= 32)
  })
})

describe('worktree-lib database slugging', () => {
  it('normalizes worktree names into postgres-safe db names', () => {
    assert.equal(databaseNameFromSlug('My Agent'), 'acp_my_agent')
    assert.equal(databaseNameFromSlug('AUT-4005/foo'), 'acp_aut_4005_foo')
    assert.ok(databaseNameFromSlug('x').startsWith('acp_'))
    assert.ok(databaseNameFromSlug('a'.repeat(80)).length <= 63)
  })

  it('buildPostgresUrl encodes credentials', () => {
    const url = buildPostgresUrl({
      database: 'acp_demo',
      port: 5433,
      password: 'p@ss',
    })
    assert.equal(url, 'postgresql://postgres:p%40ss@localhost:5433/acp_demo?schema=public')
  })
})

describe('worktree-lib branch guards', () => {
  it('sanitizeWorktreeDirectoryName strips unsafe characters', () => {
    assert.equal(sanitizeWorktreeDirectoryName('  foo bar!! '), 'foo-bar')
  })

  it('isProtectedPrimaryBranch flags main/master', () => {
    assert.equal(isProtectedPrimaryBranch('main'), true)
    assert.equal(isProtectedPrimaryBranch('feature/x'), false)
  })
})

describe('chooseDatabaseClientStrategy', () => {
  it('prefers psql when it is on PATH', () => {
    assert.deepEqual(
      chooseDatabaseClientStrategy({
        psqlOnPath: true,
        dockerOnPath: false,
        worktreesContainerRunning: false,
      }),
      { client: 'psql' },
    )
  })

  it('uses docker exec when psql is missing and the worktrees container runs', () => {
    assert.deepEqual(
      chooseDatabaseClientStrategy({
        psqlOnPath: false,
        dockerOnPath: true,
        worktreesContainerRunning: true,
      }),
      { client: 'docker-exec', containerName: WORKTREES_POSTGRES_CONTAINER },
    )
  })

  it('errors when psql and docker are both unavailable', () => {
    const result = chooseDatabaseClientStrategy({
      psqlOnPath: false,
      dockerOnPath: false,
      worktreesContainerRunning: false,
    })
    assert.ok('error' in result)
    assert.match(result.error, /psql was not found on PATH/i)
    assert.match(result.error, /docker compose -f docker-compose.worktrees.yml up -d/)
  })

  it('errors when psql is missing and the container is not running', () => {
    const result = chooseDatabaseClientStrategy({
      psqlOnPath: false,
      dockerOnPath: true,
      worktreesContainerRunning: false,
    })
    assert.ok('error' in result)
    assert.match(result.error, /container is not running/i)
    assert.match(result.error, /docker compose -f docker-compose.worktrees.yml up -d/)
  })
})

describe('ensureDatabase client selection (integration)', () => {
  it('creates a database via docker exec when psql is absent', () => {
    const calls = []
    const run = createDockerExecCommandRunner(calls)
    const strategy = detectDatabaseClientStrategy(run)
    assert.equal(strategy.client, 'docker-exec')
    const result = ensureDatabase(
      { pgHost: 'localhost', pgPort: 5433, pgUser: 'postgres', pgPassword: 'postgres' },
      'acp_test',
      { run, strategy },
    )
    assert.equal(result.client, 'docker-exec')
    assert.equal(result.created, true)
    assert.ok(calls.some((line) => line.includes('docker exec acp-worktrees-postgres')))
  })

  it('Windows: uses psql.exe from PATH without a shell, so the SQL stays one argument', () => {
    /** @type {{ command: string, args: string[], options?: { shell?: boolean } }[]} */
    const calls = []
    // Emulates cmd.exe: with shell: true the unquoted SQL is split and psql only sees its first word.
    const run = (command, args, options) => {
      calls.push({ command, args, options })
      if (command === 'where' || command === 'which') return { status: 0, stdout: '' }
      if (command === 'docker') return { status: 0, stdout: 'abc123\n' }
      if (command === 'psql' && options?.shell) {
        return { status: 1, stdout: '', stderr: 'ERROR:  syntax error at end of input\n' }
      }
      return { status: 0, stdout: '' }
    }
    const strategy = detectDatabaseClientStrategy(run)
    assert.deepEqual(strategy, { client: 'psql' })

    const result = ensureDatabase(
      { pgHost: 'localhost', pgPort: 5433, pgUser: 'postgres', pgPassword: 'postgres' },
      'acp_test',
      { run, strategy },
    )

    assert.deepEqual(result, { created: true, client: 'psql' })
    const psqlCalls = calls.filter((call) => call.command === 'psql')
    assert.equal(psqlCalls.length, 2)
    for (const call of psqlCalls) assert.ok(!call.options?.shell)
    assert.equal(psqlCalls[1].args.at(-1), 'CREATE DATABASE "acp_test"')
  })

  it('names the stderr of the failed psql command in the error', () => {
    const run = (command) =>
      command === 'psql'
        ? {
            status: 2,
            stdout: '',
            stderr:
              'psql: error: connection to server at "localhost" (::1), port 5433 failed: Connection refused\n',
          }
        : { status: 0, stdout: '' }
    assert.throws(
      () =>
        ensureDatabase(
          { pgHost: 'localhost', pgPort: 5433, pgUser: 'postgres', pgPassword: 'postgres' },
          'acp_test',
          { run, strategy: { client: 'psql' } },
        ),
      (error) => {
        assert.match(error.message, /localhost:5433/)
        assert.match(error.message, /\(::1\), port 5433 failed: Connection refused/)
        assert.match(error.message, /--database-url/)
        return true
      },
    )
  })

  it('names the container, not host:port, when docker exec fails', () => {
    const run = (command) =>
      command === 'docker'
        ? { status: 1, stdout: '', stderr: 'Error response from daemon: container is not running' }
        : { status: 0, stdout: '' }
    assert.throws(
      () =>
        ensureDatabase(
          { pgHost: 'localhost', pgPort: 5433, pgUser: 'postgres', pgPassword: 'postgres' },
          'acp_test',
          { run, strategy: { client: 'docker-exec', containerName: 'acp-worktrees-postgres' } },
        ),
      (error) => {
        assert.match(error.message, /docker exec acp-worktrees-postgres/)
        assert.doesNotMatch(error.message, /localhost:5433/)
        assert.match(error.message, /container is not running/)
        return true
      },
    )
  })
})

describe('worktree CLI parsing', () => {
  it('parseSetupArgv applies defaults and flags', () => {
    const args = parseSetupArgv(['--skip-install', '--seed-name', 'agent-a', '--pg-port', '5434'])
    assert.equal(args.skipInstall, true)
    assert.equal(args.seed, 'agent-a')
    assert.equal(args.pgPort, 5434)
    assert.equal(args.help, false)
  })

  it('parseNewArgv reads positional name and branch override', () => {
    assert.deepEqual(parseNewArgv(['my-agent', '--branch', 'feature/custom']), {
      help: false,
      name: 'my-agent',
      branch: 'feature/custom',
      base: 'origin/main',
    })
  })

  it('parseRemoveArgv reads drop-db and target', () => {
    assert.deepEqual(parseRemoveArgv(['.worktrees/x', '--drop-db']), {
      help: false,
      target: '.worktrees/x',
      dropDb: true,
      force: false,
    })
  })
})

describe('worktree git helpers', () => {
  it('parseWorktreeListPorcelain extracts paths and branches', () => {
    const raw = `worktree /repo/main
HEAD abcd
branch refs/heads/main

worktree /repo/.worktrees/a
HEAD ef01
branch refs/heads/feature/a
`
    assert.deepEqual(parseWorktreeListPorcelain(raw), [
      { path: '/repo/main', branch: 'refs/heads/main' },
      { path: '/repo/.worktrees/a', branch: 'refs/heads/feature/a' },
    ])
  })

  it('branchHasUnpushedCommits compares against origin branch', () => {
    const git = (args) => {
      const key = args.join(' ')
      if (key === 'fetch origin') return ''
      if (key.startsWith('rev-parse --verify origin/feature/x')) return 'ok'
      if (key === 'rev-list --count origin/feature/x..feature/x') return '2'
      throw new Error(`unexpected git ${key}`)
    }
    assert.equal(branchHasUnpushedCommits('/repo', 'feature/x', git), true)
  })

  it('resolveWorktreeTargetPath resolves relative targets from git root', () => {
    const git = () => '/repo/main'
    assert.equal(
      resolveWorktreeTargetPath('/repo', '.worktrees/a', '/repo/main', git),
      path.resolve('/repo', '.worktrees/a'),
    )
  })
})

describe('worktree setup plan', () => {
  it('resolveSeedName falls back to directory name', () => {
    assert.equal(resolveSeedName({}, '/tmp/.worktrees/agent-a'), 'agent-a')
  })

  it('resolvePortPair reuses metadata ports', async () => {
    const ports = await resolvePortPair({ apiPort: 3011, webPort: 5177, slot: 3 }, '/any')
    assert.deepEqual(ports, { apiPort: 3011, webPort: 5177, slot: 3 })
  })

  it('resolveDatabaseUrl builds local postgres url', () => {
    const { dbName, databaseUrl } = resolveDatabaseUrl(
      { pgHost: 'localhost', pgPort: 5433, pgUser: 'postgres', pgPassword: 'postgres' },
      'agent-a',
      null,
    )
    assert.equal(dbName, 'acp_agent_a')
    assert.match(databaseUrl, /5433\/acp_agent_a/)
  })

  it('planNewWorktree rejects duplicate paths', () => {
    assert.throws(
      () => planNewWorktree('agent-a', undefined, '/repo', () => true),
      /already exists/,
    )
  })

  it('postgresConfigFromEnv reads defaults', () => {
    assert.equal(postgresConfigFromEnv({}).pgPort, 5433)
  })
})

describe('worktree command runners', () => {
  it('runWorktreeNew wires git worktree add and setup spawn', () => {
    const calls = []
    const git = (args) => {
      calls.push(args.join(' '))
      if (args[0] === 'rev-parse') return '/repo'
      return ''
    }
    runWorktreeNew(['agent-a'], {
      cwd: '/repo',
      git,
      pathExists: () => false,
      mkdirSync: () => {},
      spawn: () => ({ status: 0 }),
    })
    assert.ok(calls.some((line) => line.includes('worktree add')))
  })
})
