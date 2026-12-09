import type { CustomerConsentService } from '../../customer-consent/customer-consent.service.js';
import { GewaehrleistungDueContactService } from './gewaehrleistung-due-contact.service.js';

describe('GewaehrleistungDueContactService', () => {
  const loadPhonePickerlConsentByCustomerIds = jest.fn();
  const service = new GewaehrleistungDueContactService({
    loadPhonePickerlConsentByCustomerIds,
  } as unknown as CustomerConsentService);

  beforeEach(() => jest.clearAllMocks());

  it('marks rows by phone consent of their customer, tenant-scoped', async () => {
    loadPhonePickerlConsentByCustomerIds.mockResolvedValue(
      new Map([
        ['c-ok', true],
        ['c-no', false],
      ]),
    );
    const rows = await service.withPhoneConsent('tenant-1', [
      { id: 's1', customer_id: 'c-ok' },
      { id: 's2', customer_id: 'c-no' },
      { id: 's3', customer_id: 'c-unknown' },
    ]);
    expect(loadPhonePickerlConsentByCustomerIds).toHaveBeenCalledWith(
      'tenant-1',
      ['c-ok', 'c-no', 'c-unknown'],
    );
    expect(rows.map((row) => row.phone_consent_allowed)).toEqual([
      true,
      false,
      false,
    ]);
  });

  it('returns an empty list for no rows', async () => {
    loadPhonePickerlConsentByCustomerIds.mockResolvedValue(new Map());
    await expect(service.withPhoneConsent('tenant-1', [])).resolves.toEqual([]);
  });
});
