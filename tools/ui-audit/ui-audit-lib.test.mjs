import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import { describe, it } from 'node:test'

import {
  assertLocalNonProduction,
  buildTestTokenClaims,
  DEFAULT_API_PORT,
  DEFAULT_DB_NAME,
  DEFAULT_WEB_PORT,
  parseUpArgv,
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
      'acp_x',
      '--api-port',
      '3403',
      '--web-port',
      '5403',
      '--allow-partial-seed',
    ])
    assert.equal(parsed.role, 'tech')
    assert.equal(parsed.reset, true)
    assert.equal(parsed.db, 'acp_x')
    assert.equal(parsed.apiPort, 3403)
    assert.equal(parsed.webPort, 5403)
    assert.equal(parsed.allowPartialSeed, true)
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

  it('returns only _VITE_FEATURE_* substitutions as VITE_FEATURE_* env vars', () => {
    assert.deepEqual(readCloudbuildViteFeatureFlags(yaml), {
      VITE_FEATURE_AGENT_SUPERVISION: 'true',
      VITE_FEATURE_OTHER: 'false',
      VITE_FEATURE_BARE: 'yes',
    })
  })

  it('handles CRLF line endings', () => {
    assert.deepEqual(readCloudbuildViteFeatureFlags(yaml.replace(/\n/g, '\r\n')), {
      VITE_FEATURE_AGENT_SUPERVISION: 'true',
      VITE_FEATURE_OTHER: 'false',
      VITE_FEATURE_BARE: 'yes',
    })
  })

  it('returns an empty object without a substitutions block', () => {
    assert.deepEqual(readCloudbuildViteFeatureFlags('steps: []\n'), {})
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
