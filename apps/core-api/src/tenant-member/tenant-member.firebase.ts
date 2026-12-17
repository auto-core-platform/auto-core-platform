import {
  Logger,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { Auth, UserRecord } from 'firebase-admin/auth';

const logger = new Logger('TenantMemberFirebase');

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

    // AUT-2384: no raw IdP text to the client; the cause stays server-side (log without the email).
    logger.error(
      `Firebase user lookup failed: code=${getFirebaseErrorCode(error) ?? 'unknown'} name=${error instanceof Error ? error.name : typeof error} message=${describeError(error, email)}`,
    );
    throw new ServiceUnavailableException(
      {
        code: TENANT_MEMBER_IDP_UNAVAILABLE_CODE,
        message:
          'The identity provider is unavailable. Try the invitation again later.',
      },
      { cause: error },
    );
  }
}

export function getFirebaseErrorCode(error: unknown): string | undefined {
  if (!isRecord(error)) {
    return undefined;
  }

  return typeof error.code === 'string' ? error.code : undefined;
}

function describeError(error: unknown, email: string): string {
  const text = error instanceof Error ? error.message : String(error);
  return text.split(email).join('[email]');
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
