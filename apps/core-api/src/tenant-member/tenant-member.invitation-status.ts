import type { Auth, UserRecord } from 'firebase-admin/auth';

export type InvitationStatus = 'INVITED' | 'ACCEPTED';

const FIREBASE_GET_USERS_LIMIT = 100;

/** A member counts as invited until Firebase records a first sign-in. */
export function invitationStatusOf(user: UserRecord): InvitationStatus {
  return user.metadata?.lastSignInTime ? 'ACCEPTED' : 'INVITED';
}

/**
 * Status per Firebase uid. Best effort: when Firebase cannot answer, the map is empty and the list simply
 * shows no invitation status, instead of failing the whole team list.
 */
export async function resolveInvitationStatuses(
  firebaseAuth: Auth,
  firebaseUids: ReadonlyArray<string | null | undefined>,
): Promise<Map<string, InvitationStatus>> {
  const statuses = new Map<string, InvitationStatus>();
  const uids = [
    ...new Set(firebaseUids.filter((uid): uid is string => Boolean(uid))),
  ];
  try {
    for (let i = 0; i < uids.length; i += FIREBASE_GET_USERS_LIMIT) {
      const result = await firebaseAuth.getUsers(
        uids.slice(i, i + FIREBASE_GET_USERS_LIMIT).map((uid) => ({ uid })),
      );
      for (const user of result.users) {
        statuses.set(user.uid, invitationStatusOf(user));
      }
    }
  } catch {
    return new Map();
  }
  return statuses;
}
