import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { encryptContactAddress } from './customer-consent-address-crypto.js';
import { contactKey, eventsForPresentContact } from './consent-contact.js';
import { grantsOfEarlierAddress } from './customer-consent-new-address.service.js';
import { canContact } from './customer-consent.permissions.js';

const OLD = 'alt@example.test';
const NEW = 'neu@example.test';

describe('consent belongs to a contact point (AUT-4700)', () => {
  const previousKey = process.env.SECRET_ENCRYPTION_KEY;

  beforeAll(() => {
    process.env.SECRET_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
  });

  afterAll(() => {
    process.env.SECRET_ENCRYPTION_KEY = previousKey;
  });

  const grant = (address: string, sequence: number) => ({
    purpose: 'SERVICE_REMINDER' as const,
    channel: 'EMAIL' as const,
    status: 'GRANTED' as const,
    sequence,
    basis: 'CONSENT' as const,
    text_version: 'v1',
    text_snapshot: 'Wording',
    contact_point: { encrypted_address: encryptContactAddress(address) },
  });
  const withdrawal = (sequence: number) => ({
    ...grant(NEW, sequence),
    status: 'REVOKED' as const,
    contact_point: null,
  });

  type Event = Parameters<typeof eventsForPresentContact>[0][number] &
    Parameters<typeof canContact>[0]['events'][number];
  const allowed = (events: Event[], email: string | null) =>
    canContact({
      purpose: 'SERVICE_REMINDER',
      channel: 'EMAIL',
      events: eventsForPresentContact(events, { email, phone: null }),
    }).allowed;

  it('allows nothing for a changed e-mail address without an answer', () => {
    expect(allowed([grant(OLD, 1)], NEW)).toBe(false);
    expect(allowed([grant(OLD, 1)], null)).toBe(false);
  });

  it('counts the old consent again after changing back', () => {
    expect(allowed([grant(OLD, 1)], OLD)).toBe(true);
    expect(allowed([grant(OLD, 1), grant(NEW, 2)], OLD)).toBe(true);
  });

  it('does not revive a consent that was withdrawn since', () => {
    expect(allowed([grant(OLD, 1), withdrawal(2)], OLD)).toBe(false);
  });

  it('ignores upper case and spaces of an e-mail address', () => {
    expect(allowed([grant(OLD, 1)], ' Alt@Example.TEST ')).toBe(true);
  });

  it('keeps a consent without a contact point as it was', () => {
    expect(allowed([{ ...grant(OLD, 1), contact_point: null }], NEW)).toBe(
      true,
    );
  });

  it('does not count an erased or unreadable contact point, and does not throw', () => {
    for (const encrypted_address of ['ERASED', 'a:b:c']) {
      const erased = { ...grant(OLD, 1), contact_point: { encrypted_address } };
      expect(allowed([erased], OLD)).toBe(false);
      expect(
        grantsOfEarlierAddress([erased] as never, { email: NEW, phone: null }),
      ).toEqual([]);
    }
  });

  it.each([
    '+43 664 1234567',
    '0043 664 1234567',
    '+43 (0) 664 1234567',
    '0664/123 45 67',
  ])('counts %s as the same number as 06641234567', (spelling) => {
    expect(contactKey('PHONE', spelling)).toBe(
      contactKey('PHONE', '06641234567'),
    );
  });

  it('keeps another number apart', () => {
    expect(contactKey('SMS', '+43 664 1234568')).not.toBe(
      contactKey('SMS', '0664 1234567'),
    );
  });
});
