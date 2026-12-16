import {
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { Auth, UserRecord } from 'firebase-admin/auth';

export const TENANT_MEMBER_IDP_UNAVAILABLE_CODE =
  'TENANT_MEMBER_IDP_UNAVAILABLE';

export async function resolveFirebaseUser(
  firebaseAuth: Auth,
  email: string,
): Promise<UserRecord> {
  try {
    const existing = await firebaseAuth.getUserByEmail(email);
    assertEmailVerified(existing, email);
    return existing;
  } catch (error) {
    if (error instanceof UnprocessableEntityException) {
      throw error;
    }

    if (getFirebaseErrorCode(error) === 'auth/user-not-found') {
      return firebaseAuth.createUser({ email });
    }

    // AUT-2384: no raw IdP text to the client; the cause stays server-side.
    throw new ServiceUnavailableException({
      code: TENANT_MEMBER_IDP_UNAVAILABLE_CODE,
      message:
        'The identity provider is unavailable. Try the invitation again later.',
    });
  }
}

export function getFirebaseErrorCode(error: unknown): string | undefined {
  if (!isRecord(error)) {
    return undefined;
  }

  return typeof error.code === 'string' ? error.code : undefined;
}

function assertEmailVerified(user: UserRecord, email: string): void {
  if (!user.emailVerified) {
    throw new UnprocessableEntityException(
      `A Firebase account for ${email} exists but its email is not verified; the user must verify it before being invited.`,
    );
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}
