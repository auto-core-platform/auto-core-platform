import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import { describe, it } from 'node:test'

import {
  assertLocalNonProduction,
  buildDatabaseEnv,
  buildTestTokenClaims,
  commandLineRunsScript,
  decideSeedAction,
  describeDownResult,
  DEFAULT_API_PORT,
  DEFAULT_DB_NAME,
  DEFAULT_WEB_PORT,
  isApiBuildStale,
  parseUpArgv,
  readCloudbuildBackendFlags,
  readCloudbuildViteFeatureFlags,
  resolveDatabaseTarget,
  resolveRoleEmail,
  signHs256Jwt,
} from './ui-audit-lib.mjs'

describe('parseUpArgv', () => {
  it('uses admin, the default DB and the default ports', () => {
    assert.deepEqual(parseUpArgv([]), {
      help: false,
      role: 'admin',
      reset: false,
      allowPartialSeed: false,
      db: DEFAULT_DB_NAME,
      apiPort: DEFAULT_API_PORT,
      webPort: DEFAULT_WEB_PORT,
    })
  })

  it('reads role, reset, db, ports and the partial-seed switch', () => {
    const parsed = parseUpArgv([
      '--role',
      'tech',
      '--reset',
      '--db',
      'acp_ui_audit_x',
      '--api-port',
      '3403',
      '--web-port',
      '5403',
      '--allow-partial-seed',
    ])
    assert.equal(parsed.role, 'tech')
    assert.equal(parsed.reset, true)
    assert.equal(parsed.db, 'acp_ui_audit_x')
    assert.equal(parsed.apiPort, 3403)
    assert.equal(parsed.webPort, 5403)
    assert.equal(parsed.allowPartialSeed, true)
  })

  it('aborts --reset for a database name without the ui-audit prefix', () => {
    assert.throws(() => parseUpArgv(['--reset', '--db', 'acp_aut_1234']), /nothing was dropped/)
    assert.throws(() => parseUpArgv(['--reset', '--db', 'postgres']), /acp_ui_audit/)
  })

  it('keeps --reset working for the default and prefixed ui-audit databases', () => {
    assert.equal(parseUpArgv(['--reset', '--db', 'acp_ui_audit']).reset, true)
    assert.equal(parseUpArgv(['--reset']).db, DEFAULT_DB_NAME)
  })

  it('still allows other database names without --reset', () => {
    assert.equal(parseUpArgv(['--db', 'acp_aut_1234']).db, 'acp_aut_1234')
  })

  it('rejects unknown flags', () => {
    assert.throws(() => parseUpArgv(['--bogus']), /bogus/)
  })

  it('rejects an invalid port', () => {
    assert.throws(() => parseUpArgv(['--api-port', 'abc']), /--api-port/)
    assert.throws(() => parseUpArgv(['--web-port', '70000']), /--web-port/)
  })

  it('rejects a DB name that is not a plain identifier', () => {
    assert.throws(() => parseUpArgv(['--db', 'x; DROP']), /--db/)
  })
})

describe('resolveRoleEmail', () => {
  it('maps the role shortcuts to seed users', () => {
    assert.equal(resolveRoleEmail('admin'), 'testauto@auto.core.at')
    assert.equal(resolveRoleEmail('tech'), 'tablet-mechanic@auto.core.at')
  })

  it('accepts any e-mail address', () => {
    assert.equal(resolveRoleEmail('Someone@Example.com'), 'someone@example.com')
  })

  it('rejects anything else', () => {
    assert.throws(() => resolveRoleEmail('owner'), /--role/)
  })
})

describe('readCloudbuildViteFeatureFlags', () => {
  const yaml = [
    'substitutions:',
    '  _BACKEND_PROJECT: demo',
    '  # comment',
    '  _VITE_FEATURE_AGENT_SUPERVISION: "true"',
    "  _VITE_FEATURE_OTHER: 'false'  # trailing comment",
    '  _VITE_FEATURE_BARE: yes',
    '  _VITE_FIREBASE_PROJECT_ID: demo',
    'steps:',
    '  - name: x',
    '    env:',
    '      - _VITE_FEATURE_IGNORED: "true"',
    '        export VITE_FEATURE_AGENT_SUPERVISION="${_VITE_FEATURE_AGENT_SUPERVISION}"',
  ].join('\n')

  for (const [lineEndings, eol] of [
    ['LF', '\n'],
    ['CRLF', '\r\n'],
  ]) {
    it(`returns only _VITE_FEATURE_* substitutions as VITE_FEATURE_* env vars (${lineEndings})`, () => {
      assert.deepEqual(readCloudbuildViteFeatureFlags(yaml.replace(/\n/g, eol)), {
        VITE_FEATURE_AGENT_SUPERVISION: 'true',
        VITE_FEATURE_OTHER: 'false',
        VITE_FEATURE_BARE: 'yes',
      })
    })
  }

  it('returns an empty object without a substitutions block', () => {
    assert.deepEqual(readCloudbuildViteFeatureFlags('steps: []\n'), {})
  })
})

describe('readCloudbuildBackendFlags', () => {
  const yaml = [
    'substitutions:',
    '  _CUSTOMER_ESTIMATE_SEND_ENABLED: "true"',
    '  _OFF_FLAG: "false"',
    'steps:',
    '  - name: x',
    '    args:',
    '      - |',
    '        gcloud run deploy a \\',
    '          --set-env-vars "NODE_ENV=production,PUSH_ENABLED=true,INVOICE_BRANDING_WRITER_ENABLED=true,CUSTOMER_ESTIMATE_SEND_ENABLED=${_CUSTOMER_ESTIMATE_SEND_ENABLED},ACCOUNTING_EXPORT_RZL_SERIALIZER_ENABLED=true,CLOUD_TASKS_ENABLED=true" \\',
  ].join('\n')

  for (const [lineEndings, eol] of [
    ['LF', '\n'],
    ['CRLF', '\r\n'],
  ]) {
    it(`returns only allowlisted *_ENABLED=true switches (${lineEndings})`, () => {
      assert.deepEqual(readCloudbuildBackendFlags(yaml.replace(/\n/g, eol)), {
        INVOICE_BRANDING_WRITER_ENABLED: 'true',
        CUSTOMER_ESTIMATE_SEND_ENABLED: 'true',
        ACCOUNTING_EXPORT_RZL_SERIALIZER_ENABLED: 'true',
      })
    })
  }

  it('skips switches whose substitution is not true', () => {
    const off =
      'substitutions:\n  _X: "false"\nsteps:\n  --set-env-vars "CUSTOMER_ESTIMATE_SEND_ENABLED=${_X}"\n'
    assert.deepEqual(readCloudbuildBackendFlags(off), {})
  })

  it('returns an empty object without --set-env-vars', () => {
    assert.deepEqual(readCloudbuildBackendFlags('steps: []\n'), {})
  })

  it('finds the invoice branding writer in the real cloudbuild.yaml', () => {
    const real = readCloudbuildBackendFlags(
      fs.readFileSync(new URL('../../cloudbuild.yaml', import.meta.url), 'utf8'),
    )
    assert.equal(real.INVOICE_BRANDING_WRITER_ENABLED, 'true')
    assert.equal(real.CUSTOMER_ESTIMATE_SEND_ENABLED, 'true')
  })
})

describe('signHs256Jwt', () => {
  it('produces a token that verifies with the same secret', () => {
    const secret = 'x'.repeat(40)
    const token = signHs256Jwt({ sub: 'u1', email: 'a@b.c' }, secret)
    const [header, payload, signature] = token.split('.')
    assert.deepEqual(JSON.parse(Buffer.from(header, 'base64url').toString()), {
      alg: 'HS256',
      typ: 'JWT',
    })
    assert.deepEqual(JSON.parse(Buffer.from(payload, 'base64url').toString()), {
      sub: 'u1',
      email: 'a@b.c',
    })
    const expected = crypto
      .createHmac('sha256', secret)
      .update(`${header}.${payload}`)
      .digest('base64url')
    assert.equal(signature, expected)
  })

  it('refuses a short secret', () => {
    assert.throws(() => signHs256Jwt({ sub: 'u1' }, 'short'), /32/)
  })
})

describe('buildTestTokenClaims', () => {
  it('builds the local-test-fixture claims the API accepts', () => {
    const claims = buildTestTokenClaims({
      sub: 'uid-1',
      email: 'testauto@auto.core.at',
      nowSeconds: 1000,
      ttlSeconds: 60,
    })
    assert.deepEqual(claims, {
      sub: 'uid-1',
      email: 'testauto@auto.core.at',
      iss: 'local-test-fixture',
      emailVerified: true,
      auth_time: 1000,
      iat: 1000,
      exp: 1060,
    })
  })
})

describe('assertLocalNonProduction', () => {
  const local = 'postgresql://postgres:postgres@127.0.0.1:5433/acp_ui_audit?schema=public'

  it('accepts a local database outside production', () => {
    assert.doesNotThrow(() => assertLocalNonProduction({ nodeEnv: undefined, databaseUrl: local }))
    assert.doesNotThrow(() =>
      assertLocalNonProduction({
        nodeEnv: 'development',
        databaseUrl: 'postgresql://u:p@localhost:5432/x',
      }),
    )
  })

  it('aborts when NODE_ENV is production', () => {
    assert.throws(
      () => assertLocalNonProduction({ nodeEnv: 'production', databaseUrl: local }),
      /NODE_ENV=production/,
    )
  })

  it('aborts when the database is not on localhost', () => {
    assert.throws(
      () =>
        assertLocalNonProduction({
          nodeEnv: undefined,
          databaseUrl: 'postgresql://u:p@ep-cool.neon.tech/db',
        }),
      /localhost/,
    )
  })

  it('does not print the database password in the error', () => {
    assert.throws(
      () =>
        assertLocalNonProduction({
          nodeEnv: undefined,
          databaseUrl: 'postgresql://u:s3cret@db.example.com/db',
        }),
      (error) => !String(error.message).includes('s3cret'),
    )
  })
})

describe('resolveDatabaseTarget', () => {
  it('defaults to the worktrees Postgres container', () => {
    assert.deepEqual(resolveDatabaseTarget({ db: 'acp_ui_audit', env: {} }), {
      fromEnv: false,
      dbName: 'acp_ui_audit',
      pgHost: '127.0.0.1',
      pgPort: 5433,
      pgUser: 'postgres',
      pgPassword: 'postgres',
      databaseUrl: 'postgresql://postgres:postgres@127.0.0.1:5433/acp_ui_audit?schema=public',
    })
  })

  it('takes server and credentials from DATABASE_URL but keeps its own DB name', () => {
    const target = resolveDatabaseTarget({
      db: 'acp_ui_audit',
      env: { DATABASE_URL: 'postgresql://me:pw@localhost:5432/my_dev_db?schema=public' },
    })
    assert.equal(target.fromEnv, true)
    assert.equal(target.dbName, 'acp_ui_audit')
    assert.equal(target.pgHost, 'localhost')
    assert.equal(target.pgPort, 5432)
    assert.equal(target.pgUser, 'me')
    assert.equal(target.pgPassword, 'pw')
    assert.equal(
      target.databaseUrl,
      'postgresql://me:pw@localhost:5432/acp_ui_audit?schema=public',
    )
  })
})

describe('buildDatabaseEnv', () => {
  it('points the pooled URL at the ui-audit database too, so a .env value cannot win', () => {
    const url = 'postgresql://postgres:postgres@127.0.0.1:5433/acp_ui_audit?schema=public'
    assert.deepEqual(buildDatabaseEnv(url), { DATABASE_URL: url, DATABASE_URL_POOLED: url })
  })
})

describe('isApiBuildStale', () => {
  for (const { name, input, stale } of [
    {
      name: 'is stale without a dist entry',
      input: { distEntryExists: false, builtAtMs: 500, sourcesNewestMs: 100 },
      stale: true,
    },
    {
      name: 'is stale when a source is newer than the last build',
      input: { distEntryExists: true, builtAtMs: 100, sourcesNewestMs: 200 },
      stale: true,
    },
    {
      name: 'is fresh when the last build is newer than every source',
      input: { distEntryExists: true, builtAtMs: 300, sourcesNewestMs: 200 },
      stale: false,
    },
  ]) {
    it(name, () => {
      assert.equal(isApiBuildStale(input), stale)
    })
  }
})

describe('commandLineRunsScript', () => {
  // String.raw keeps the backslashes; in a plain string \G would become G and \n a newline.
  const script = String.raw`C:\GIT\acp\apps\core-api\dist\main.js`

  it('uses a real Windows path with backslashes', () => {
    assert.deepEqual(script.split('\\'), ['C:', 'GIT', 'acp', 'apps', 'core-api', 'dist', 'main.js'])
  })

  it('matches the recorded script on Windows regardless of case and quotes', () => {
    const commandLine = String.raw`"C:\Program Files\nodejs\node.exe" "c:\git\ACP\apps\core-api\dist\main.js"`
    assert.equal(commandLineRunsScript(commandLine, script, 'win32'), true)
  })

  it('rejects the same script from another checkout on Windows', () => {
    const commandLine = String.raw`"C:\Program Files\nodejs\node.exe" C:\GIT\acp\.worktrees\other\apps\core-api\dist\main.js`
    assert.equal(commandLineRunsScript(commandLine, script, 'win32'), false)
  })

  it('is case-sensitive on Linux', () => {
    const linuxScript = '/home/dev/acp/apps/core-web/node_modules/vite/bin/vite.js'
    assert.equal(commandLineRunsScript(`node ${linuxScript} --port 5199`, linuxScript, 'linux'), true)
    assert.equal(
      commandLineRunsScript(`node ${linuxScript.toUpperCase()}`, linuxScript, 'linux'),
      false,
    )
  })

  it('rejects an unrelated process that reuses the PID', () => {
    assert.equal(commandLineRunsScript(String.raw`C:\Windows\explorer.exe`, script, 'win32'), false)
  })

  it('rejects a missing command line or script', () => {
    assert.equal(commandLineRunsScript(null, script, 'win32'), false)
    assert.equal(commandLineRunsScript('node main.js', undefined, 'win32'), false)
  })
})

describe('describeDownResult', () => {
  for (const { name, input, exitCode, levels } of [
    {
      name: 'reports nothing to stop with exit 0',
      input: { stopped: [], skipped: [], busyPorts: [] },
      exitCode: 0,
      levels: ['info'],
    },
    {
      name: 'reports stopped trees with exit 0',
      input: { stopped: [11, 12], skipped: [], busyPorts: [] },
      exitCode: 0,
      levels: ['info'],
    },
    {
      name: 'treats a busy port as information when ui-audit stopped nothing (foreign process)',
      input: { stopped: [], skipped: [], busyPorts: [3385] },
      exitCode: 0,
      levels: ['info', 'info'],
    },
    {
      name: 'fails when a port stays busy after ui-audit stopped its processes',
      input: { stopped: [11], skipped: [], busyPorts: [5199] },
      exitCode: 1,
      levels: ['info', 'error'],
    },
    {
      name: 'mentions skipped PIDs before the summary',
      input: { stopped: [], skipped: [42], busyPorts: [] },
      exitCode: 0,
      levels: ['info', 'info'],
    },
  ]) {
    it(name, () => {
      const result = describeDownResult(input)
      assert.equal(result.exitCode, exitCode)
      assert.deepEqual(
        result.messages.map((message) => message.level),
        levels,
      )
    })
  }

  it('names the foreign ports in the information line', () => {
    const { messages } = describeDownResult({ stopped: [], skipped: [], busyPorts: [3385, 5199] })
    assert.match(messages.at(-1).text, /3385, 5199/)
    assert.doesNotMatch(messages.at(-1).text, /ERROR/)
  })
})

describe('decideSeedAction', () => {
  it('does not seed an existing seeded database without a status file', () => {
    assert.equal(
      decideSeedAction({ created: false, hasStateFile: false, hasSeedData: true }),
      'adopt',
    )
  })

  it('seeds a new or empty database', () => {
    assert.equal(decideSeedAction({ created: true, hasStateFile: false, hasSeedData: false }), 'seed')
    assert.equal(decideSeedAction({ created: false, hasStateFile: false, hasSeedData: false }), 'seed')
  })

  it('trusts the status file of an existing database', () => {
    assert.equal(decideSeedAction({ created: false, hasStateFile: true, hasSeedData: true }), 'keep')
    assert.equal(decideSeedAction({ created: false, hasStateFile: true, hasSeedData: false }), 'keep')
  })

  it('ignores a stale status file when the database was just created', () => {
    assert.equal(decideSeedAction({ created: true, hasStateFile: true, hasSeedData: false }), 'seed')
  })
})
