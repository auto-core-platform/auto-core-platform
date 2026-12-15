import type { Auth, UserRecord } from 'firebase-admin/auth';

/** Opt-in switch set by `npm run ui-audit:up`; honoured only together with NODE_ENV=test. */
export const FIREBASE_ADMIN_STUB_ENV = 'FIREBASE_ADMIN_STUB';

export function isFirebaseAdminStubEnabled(): boolean {
  return (
    process.env.NODE_ENV === 'test' &&
    process.env[FIREBASE_ADMIN_STUB_ENV] === 'true'
  );
}

function notFound(): Error {
  return Object.assign(new Error('There is no user record.'), {
    code: 'auth/user-not-found',
  });
}

/**
 * In-memory Firebase Admin Auth for the local UI-audit mode: no network, no credentials.
 * Covers the calls used by the invite flows; verifyIdToken always rejects.
 */
export function createInMemoryFirebaseAdminAuth(): Auth {
  const users = new Map<string, UserRecord>();

  const stub = {
    getUserByEmail: (email: string) => {
      const user = [...users.values()].find(
        (candidate) => candidate.email === email.toLowerCase(),
      );
      return user ? Promise.resolve(user) : Promise.reject(notFound());
    },
    createUser: (props: { email?: string }) => {
      const email = (props.email ?? '').toLowerCase();
      const uid = `ui-audit-${users.size + 1}-${email.replace(/[^a-z0-9]/g, '-')}`;
      const user = {
        uid,
        email,
        emailVerified: true,
        customClaims: {},
        metadata: {},
      } as unknown as UserRecord;
      users.set(uid, user);
      return Promise.resolve(user);
    },
    getUser: (uid: string) => {
      const user = users.get(uid);
      return user ? Promise.resolve(user) : Promise.reject(notFound());
    },
    getUsers: (identifiers: Array<{ uid: string }>) =>
      Promise.resolve({
        users: identifiers.flatMap(({ uid }) => users.get(uid) ?? []),
        notFound: [],
      }),
    setCustomUserClaims: (uid: string, claims: object | null) => {
      const user = users.get(uid);
      if (user) {
        (user as { customClaims?: object }).customClaims = claims ?? {};
      }
      return Promise.resolve();
    },
    revokeRefreshTokens: () => Promise.resolve(),
    generatePasswordResetLink: (email: string) =>
      Promise.resolve(
        `https://ui-audit.local.test/reset-password?email=${encodeURIComponent(email)}`,
      ),
    verifyIdToken: () =>
      Promise.reject(
        Object.assign(new Error('invalid token'), {
          code: 'auth/invalid-id-token',
        }),
      ),
  };
  return stub as unknown as Auth;
}
