import { describe, expect, it, vi, type Mock } from 'vitest';
import {
  Logger,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { Auth, UserRecord } from 'firebase-admin/auth';
import {
  getFirebaseErrorCode,
  resolveFirebaseUser,
} from './tenant-member.firebase.js';

const verifiedUser = {
  uid: 'uid-1',
  email: 'tech@autocore.com',
  emailVerified: true,
} as UserRecord;

function createFirebaseAuth(getUserByEmail: Mock, createUser = vi.fn()) {
  return { getUserByEmail, createUser } as unknown as Auth;
}

describe('resolveFirebaseUser', () => {
  it('returns an existing Firebase account whose email is verified', async () => {
    const createUser = vi.fn();
    const auth = createFirebaseAuth(
      vi.fn().mockResolvedValue(verifiedUser),
      createUser,
    );

    await expect(resolveFirebaseUser(auth, 'tech@autocore.com')).resolves.toBe(
      verifiedUser,
    );
    expect(createUser).not.toHaveBeenCalled();
  });

  it('rejects an existing account whose email is not verified', async () => {
    const createUser = vi.fn();
    const auth = createFirebaseAuth(
      vi.fn().mockResolvedValue({ ...verifiedUser, emailVerified: false }),
      createUser,
    );

    await expect(
      resolveFirebaseUser(auth, 'tech@autocore.com'),
    ).rejects.toBeInstanceOf(UnprocessableEntityException);
    expect(createUser).not.toHaveBeenCalled();
  });

  it('provisions a Firebase account when none exists for the email', async () => {
    const createUser = vi.fn().mockResolvedValue(verifiedUser);
    const auth = createFirebaseAuth(
      vi.fn().mockRejectedValue({ code: 'auth/user-not-found' }),
      createUser,
    );

    await expect(resolveFirebaseUser(auth, 'tech@autocore.com')).resolves.toBe(
      verifiedUser,
    );
    expect(createUser).toHaveBeenCalledWith({ email: 'tech@autocore.com' });
  });

  it.each([
    ['an Error', new Error('network down for tech@autocore.com')],
    ['a non-Error value', 'boom'],
  ])(
    'maps lookup failures (%s) to TENANT_MEMBER_IDP_UNAVAILABLE (503) without raw text',
    async (_label, failure) => {
      const logSpy = vi
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => undefined);
      const auth = createFirebaseAuth(vi.fn().mockRejectedValue(failure));

      const error = await resolveFirebaseUser(auth, 'tech@autocore.com').catch(
        (e: unknown) => e,
      );

      expect(error).toBeInstanceOf(ServiceUnavailableException);
      const body = (error as ServiceUnavailableException).getResponse();
      expect(body).toMatchObject({ code: 'TENANT_MEMBER_IDP_UNAVAILABLE' });
      expect(JSON.stringify(body)).not.toContain('network down');
      expect(JSON.stringify(body)).not.toContain('boom');
      expect(JSON.stringify(body)).not.toContain('tech@autocore.com');
      expect((error as ServiceUnavailableException).cause).toBe(failure);
      expect(logSpy).toHaveBeenCalledTimes(1);
      const logged = String(logSpy.mock.calls[0][0]);
      expect(logged).toContain('Firebase user lookup failed');
      expect(logged).not.toContain('tech@autocore.com');
      logSpy.mockRestore();
    },
  );
});

describe('getFirebaseErrorCode', () => {
  it('returns the string code carried by an error-like object', () => {
    expect(getFirebaseErrorCode({ code: 'auth/user-not-found' })).toBe(
      'auth/user-not-found',
    );
  });

  it('returns undefined when the code is not a string or the value is not an object', () => {
    expect(getFirebaseErrorCode({ code: 42 })).toBeUndefined();
    expect(getFirebaseErrorCode(new Error('plain'))).toBeUndefined();
    expect(getFirebaseErrorCode(null)).toBeUndefined();
    expect(getFirebaseErrorCode('auth/user-not-found')).toBeUndefined();
  });
});
