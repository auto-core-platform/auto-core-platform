import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CustomerContactHintService } from '../../customer-consent/customer-contact-hint.service.js';
import type { CustomerConsentService } from '../../customer-consent/customer-consent.service.js';
import { GewaehrleistungDueContactService } from './gewaehrleistung-due-contact.service.js';

describe('GewaehrleistungDueContactService', () => {
  const loadPhoneContactStateBySite = vi.fn();
  const loadHints = vi.fn();
  const service = new GewaehrleistungDueContactService(
    { loadPhoneContactStateBySite } as unknown as CustomerConsentService,
    { loadHints } as unknown as CustomerContactHintService,
  );

  beforeEach(() => {
    vi.clearAllMocks();
    loadHints.mockResolvedValue([]);
  });

  it('adds the customer hint of each row (AUT-3681)', async () => {
    const hint = {
      block_level: 'ALL',
      block_reason: 'Zahlungsausfall',
      do_not_contact: false,
    };
    loadPhoneContactStateBySite.mockResolvedValue(['UNKNOWN']);
    loadHints.mockResolvedValue([hint]);

    const [row] = await service.withPhoneConsent('tenant-1', [
      { customer_id: 'c-blocked', site: { id: 'site-a' } },
    ]);

    expect(row.customer_hint).toEqual(hint);
    expect(loadHints).toHaveBeenCalledWith('tenant-1', [
      { customerId: 'c-blocked', siteId: 'site-a' },
    ]);
  });

  it('answers the further numbers in one key order (AUT-4905)', async () => {
    loadPhoneContactStateBySite.mockResolvedValue(['GRANTED']);

    const [row] = await service.withPhoneConsent('tenant-1', [
      {
        customer_id: 'c-1',
        customer: {
          phone: '0664 1234567',
          further_phones: [{ note: null, kind: 'WORK', phone: '0316 555123' }],
        },
      },
    ]);

    expect(JSON.stringify(row.customer)).toBe(
      '{"phone":"0664 1234567","further_phones":[{"phone":"0316 555123","kind":"WORK","note":null}]}',
    );
  });

  it('marks rows by phone consent of their customer, tenant-scoped', async () => {
    loadPhoneContactStateBySite.mockResolvedValue([
      'GRANTED',
      'BLOCKED',
      'UNKNOWN',
    ]);
    const rows = await service.withPhoneConsent('tenant-1', [
      { id: 's1', customer_id: 'c-ok', site: { id: 'site-a' } },
      { id: 's2', customer_id: 'c-no', site: { id: 'site-b' } },
      { id: 's3', customer_id: 'c-unknown' },
    ]);
    expect(loadPhoneContactStateBySite).toHaveBeenCalledWith('tenant-1', [
      { customerId: 'c-ok', siteId: 'site-a' },
      { customerId: 'c-no', siteId: 'site-b' },
      { customerId: 'c-unknown', siteId: null },
    ]);
    expect(rows.map((row) => row.phone_consent_allowed)).toEqual([
      true,
      false,
      false,
    ]);
    // Never asked and objected are told apart (AUT-3688).
    expect(rows.map((row) => row.phone_contact)).toEqual([
      'GRANTED',
      'BLOCKED',
      'UNKNOWN',
    ]);
  });

  it('returns an empty list for no rows', async () => {
    loadPhoneContactStateBySite.mockResolvedValue([]);
    await expect(service.withPhoneConsent('tenant-1', [])).resolves.toEqual([]);
  });
});
