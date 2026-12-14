export interface BankDisplayUser {
  firstName: string | null;
  lastName: string | null;
  email: string;
}

export const BANK_USER_NAME_SELECT = {
  firstName: true,
  lastName: true,
  email: true,
} as const;

/** Anzeigename für „wer/wann“-Angaben: Vor-/Nachname, sonst E-Mail. */
export function userDisplayName(
  user: BankDisplayUser | null | undefined,
): string | null {
  if (!user) return null;
  const name = [user.firstName, user.lastName]
    .map((part) => part?.trim())
    .filter(Boolean)
    .join(' ');
  return name || user.email;
}
