/**
 * Full-stack Playwright harness auth seam (non-production, `VITE_E2E_TEST_TOKEN` only). The harness has no Firebase,
 * so the sign-in form cannot switch users. Dispatching `acp:e2e-test-sign-in` on `window` with an identity signs the
 * shell in as that user through the regular uid-change path.
 */

export type E2ETestTokenIdentity = {
  uid: string
  email: string | null
  displayName: string | null
  claims?: Record<string, unknown>
}

export const E2E_TEST_SIGN_IN_EVENT = 'acp:e2e-test-sign-in'

const DEFAULT_E2E_TEST_TOKEN_IDENTITY: E2ETestTokenIdentity = {
  uid: 'e2e-fullstack-user',
  email: 'e2e-fullstack@auto.core.test',
  displayName: 'E2E Fullstack',
}

function readClaimString(claims: Record<string, unknown>, key: string): string | null {
  const value = claims[key]
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function decodeJwtClaims(token: string): Record<string, unknown> | null {
  const payload = token.split('.')[1]
  if (!payload) return null
  try {
    const base64 = payload.replace(/-/g, '+').replace(/_/g, '/')
    const json = decodeURIComponent(
      Array.from(atob(base64), (char) => `%${char.charCodeAt(0).toString(16).padStart(2, '0')}`).join(''),
    )
    const parsed: unknown = JSON.parse(json)
    return typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, unknown>) : null
  } catch {
    return null
  }
}

/** Identity of the signed test token (`sub`, `email`, `name`); the placeholder only when the token has none. */
export function resolveE2ETestTokenIdentity(token: string | null): E2ETestTokenIdentity {
  const claims = token ? decodeJwtClaims(token) : null
  const uid = claims ? readClaimString(claims, 'sub') : null
  if (!claims || !uid) return DEFAULT_E2E_TEST_TOKEN_IDENTITY
  return {
    uid,
    email: readClaimString(claims, 'email'),
    displayName: readClaimString(claims, 'name'),
  }
}
