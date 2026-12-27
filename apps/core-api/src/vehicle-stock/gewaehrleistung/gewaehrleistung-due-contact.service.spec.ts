import type { CustomerConsentService } from '../../customer-consent/customer-consent.service.js';
import { GewaehrleistungDueContactService } from './gewaehrleistung-due-contact.service.js';

describe('GewaehrleistungDueContactService', () => {
  const loadPhoneConsentBySite = jest.fn();
  const service = new GewaehrleistungDueContactService({
    loadPhoneConsentBySite,
  } as unknown as CustomerConsentService);

  beforeEach(() => jest.clearAllMocks());

  it('marks rows by phone consent of their customer, tenant-scoped', async () => {
    loadPhoneConsentBySite.mockResolvedValue([true, false, false]);
    const rows = await service.withPhoneConsent('tenant-1', [
      { id: 's1', customer_id: 'c-ok', site: { id: 'site-a' } },
      { id: 's2', customer_id: 'c-no', site: { id: 'site-b' } },
      { id: 's3', customer_id: 'c-unknown' },
    ]);
    expect(loadPhoneConsentBySite).toHaveBeenCalledWith('tenant-1', [
      { customerId: 'c-ok', siteId: 'site-a' },
      { customerId: 'c-no', siteId: 'site-b' },
      { customerId: 'c-unknown', siteId: null },
    ]);
    expect(rows.map((row) => row.phone_consent_allowed)).toEqual([
      true,
      false,
      false,
    ]);
  });

  it('returns an empty list for no rows', async () => {
    loadPhoneConsentBySite.mockResolvedValue([]);
    await expect(service.withPhoneConsent('tenant-1', [])).resolves.toEqual([]);
  });
});
