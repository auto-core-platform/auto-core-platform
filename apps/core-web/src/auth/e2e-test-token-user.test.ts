import { describe, expect, it } from 'vitest'
import { resolveE2ETestTokenIdentity } from '@/auth/e2e-test-token-user'

function tokenFor(claims: Record<string, unknown>) {
  const encode = (value: unknown) =>
    Buffer.from(JSON.stringify(value), 'utf8').toString('base64url')
  return `${encode({ alg: 'HS256' })}.${encode(claims)}.signature`
}

describe('resolveE2ETestTokenIdentity', () => {
  it('uses sub, email and name of an admin token', () => {
    expect(
      resolveE2ETestTokenIdentity(tokenFor({ sub: 'uid-admin', email: 'testauto@auto.core.at', name: 'Test Auto' })),
    ).toEqual({ uid: 'uid-admin', email: 'testauto@auto.core.at', displayName: 'Test Auto' })
  })

  it('uses the TECH user of a TECH token and decodes non-ASCII names', () => {
    expect(
      resolveE2ETestTokenIdentity(tokenFor({ sub: 'uid-tech', email: 'tablet-mechanic@auto.core.at', name: 'Jörg Müller' })),
    ).toEqual({ uid: 'uid-tech', email: 'tablet-mechanic@auto.core.at', displayName: 'Jörg Müller' })
  })

  it('keeps a missing email or name empty', () => {
    expect(resolveE2ETestTokenIdentity(tokenFor({ sub: 'uid-x' }))).toEqual({
      uid: 'uid-x',
      email: null,
      displayName: null,
    })
  })

  it.each([null, 'not-a-jwt', 'a.%%%.c', tokenFor({ email: 'no-sub@auto.core.at' })])(
    'falls back to the placeholder for %s',
    (token) => {
      expect(resolveE2ETestTokenIdentity(token)).toEqual({
        uid: 'e2e-fullstack-user',
        email: 'e2e-fullstack@auto.core.test',
        displayName: 'E2E Fullstack',
      })
    },
  )
})
