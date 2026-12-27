import type { CustomerConsentService } from '../../customer-consent/customer-consent.service.js';
import { GewaehrleistungDueContactService } from './gewaehrleistung-due-contact.service.js';

describe('GewaehrleistungDueContactService', () => {
  const loadPhoneContactStateBySite = jest.fn();
  const service = new GewaehrleistungDueContactService({
    loadPhoneContactStateBySite,
  } as unknown as CustomerConsentService);

  beforeEach(() => jest.clearAllMocks());

  it('marks rows by phone consent of their customer, tenant-scoped', async () => {
    loadPhoneContactStateBySite.mockResolvedValue(['GRANTED', 'BLOCKED', 'UNKNOWN']);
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
