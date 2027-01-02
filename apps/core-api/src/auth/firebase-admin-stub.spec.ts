import { afterEach, describe, expect, it } from 'vitest';
import { resolveFirebaseUser } from '../tenant-member/tenant-member.firebase.js';
import { getFirebaseAdminAuth } from './firebase-admin.js';
import {
  createInMemoryFirebaseAdminAuth,
  FIREBASE_ADMIN_STUB_ENV,
  isFirebaseAdminStubEnabled,
} from './firebase-admin-stub.js';

describe('in-memory Firebase Admin stub', () => {
  afterEach(() => {
    delete process.env[FIREBASE_ADMIN_STUB_ENV];
  });

  it('creates an invited user once and resolves it again by email', async () => {
    const auth = createInMemoryFirebaseAdminAuth();
    const first = await resolveFirebaseUser(auth, 'neu@auto.core.at');
    const second = await resolveFirebaseUser(auth, 'NEU@auto.core.at');
    expect(second.uid).toBe(first.uid);
    const status = await auth.getUsers([{ uid: first.uid }]);
    expect(status.users).toHaveLength(1);
    await expect(
      auth.generatePasswordResetLink('neu@auto.core.at'),
    ).resolves.toContain('neu%40auto.core.at');
  });

  it('is returned by getFirebaseAdminAuth only when explicitly enabled', async () => {
    process.env[FIREBASE_ADMIN_STUB_ENV] = 'true';
    const auth = getFirebaseAdminAuth();
    expect(getFirebaseAdminAuth()).toBe(auth);
    await expect(auth.getUserByEmail('x@auto.core.at')).rejects.toMatchObject({
      code: 'auth/user-not-found',
    });
    delete process.env[FIREBASE_ADMIN_STUB_ENV];
    expect(isFirebaseAdminStubEnabled()).toBe(false);
  });

  it.each([
    { nodeEnv: 'test', flag: 'true', expected: true },
    { nodeEnv: 'test', flag: undefined, expected: false },
    { nodeEnv: 'test', flag: 'false', expected: false },
    { nodeEnv: 'production', flag: 'true', expected: false },
  ])(
    'NODE_ENV=$nodeEnv with flag $flag enables the stub: $expected',
    ({ nodeEnv, flag, expected }) => {
      const env = process.env as Record<string, string | undefined>;
      const previous = env.NODE_ENV;
      env.NODE_ENV = nodeEnv;
      if (flag === undefined) delete env[FIREBASE_ADMIN_STUB_ENV];
      else env[FIREBASE_ADMIN_STUB_ENV] = flag;
      try {
        expect(isFirebaseAdminStubEnabled()).toBe(expected);
      } finally {
        env.NODE_ENV = previous;
      }
    },
  );
});
