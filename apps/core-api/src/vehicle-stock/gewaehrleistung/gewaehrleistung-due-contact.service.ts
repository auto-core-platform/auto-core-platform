import { Injectable } from '@nestjs/common';
import { CustomerConsentService } from '../../customer-consent/customer-consent.service.js';

/**
 * Adds the call permission to Gewährleistung-due rows (AUT-1765): `phone_consent_allowed` is false without an active
 * phone consent or when the customer is contact-blocked, so the list can warn before anyone calls.
 */
@Injectable()
export class GewaehrleistungDueContactService {
  constructor(private readonly customerConsent: CustomerConsentService) {}

  async withPhoneConsent<T extends { customer_id: string }>(
    tenantId: string,
    rows: T[],
  ): Promise<Array<T & { phone_consent_allowed: boolean }>> {
    const consentByCustomer =
      await this.customerConsent.loadPhonePickerlConsentByCustomerIds(
        tenantId,
        rows.map((row) => row.customer_id),
      );
    return rows.map((row) => ({
      ...row,
      phone_consent_allowed: consentByCustomer.get(row.customer_id) ?? false,
    }));
  }
}
