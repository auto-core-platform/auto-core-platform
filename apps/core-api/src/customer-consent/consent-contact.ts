import type {
  CustomerConsentChannel,
  CustomerConsentStatus,
} from '@prisma/client';
import { normalizePhone } from '../customer/customer-phone.util.js';
import { decryptContactAddress } from './customer-consent-address-crypto.js';

/** The customer's address and number as they are now. */
export type PresentContact = { email: string | null; phone: string | null };

type ContactBoundEvent = {
  channel: CustomerConsentChannel;
  status: CustomerConsentStatus;
  contact_point?: { encrypted_address: string } | null;
};

/**
 * Comparison key of an address (AUT-4700): upper case, spaces and the spelling of the country code do not make
 * it another mailbox or number.
 */
export function contactKey(
  channel: CustomerConsentChannel,
  raw: string | null | undefined,
): string | null {
  if (channel === 'EMAIL') {
    return (raw ?? '').replace(/\s+/g, '').toLowerCase() || null;
  }
  return normalizePhone((raw ?? '').replace(/\(0\)/g, ''));
}

/** The stored address, or null when the erasure overwrote it or it cannot be read. */
function readAddress(encrypted: string): string | null {
  try {
    return decryptContactAddress(encrypted);
  } catch {
    return null;
  }
}

/** Whether the contact point of a consent can no longer be read, for example after a GDPR erasure. */
export function hasUnreadableContactPoint(event: ContactBoundEvent): boolean {
  return (
    !!event.contact_point &&
    readAddress(event.contact_point.encrypted_address) === null
  );
}

/** Whether a consent's contact point is the present one. A consent without a contact point stays as it was. */
export function isForPresentContact(
  event: ContactBoundEvent,
  present: PresentContact,
): boolean {
  if (!event.contact_point) return true;
  const stored = readAddress(event.contact_point.encrypted_address);
  if (stored === null) return false;
  const current = event.channel === 'EMAIL' ? present.email : present.phone;
  return (
    contactKey(event.channel, current) === contactKey(event.channel, stored)
  );
}

/**
 * The ledger events that count for the present contact: a grant only for its own contact point, a withdrawal
 * always. So a changed address has no consent, and changing back revives it unless it was withdrawn since.
 */
export function eventsForPresentContact<T extends ContactBoundEvent>(
  events: T[],
  present: PresentContact,
): T[] {
  return events.filter(
    (event) =>
      event.status === 'REVOKED' || isForPresentContact(event, present),
  );
}
