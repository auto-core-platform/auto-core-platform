import { Injectable } from '@nestjs/common';
import type { PhoneContactState } from '../../customer-consent/phone-call-permission.js';
import { CustomerConsentService } from '../../customer-consent/customer-consent.service.js';

/**
 * Adds the call permission to Gewährleistung-due rows (AUT-1765): `phone_consent_allowed` is false without an active
 * phone consent or when the customer is contact-blocked, so the list can warn before anyone calls. `phone_contact`
 * tells "never asked" (UNKNOWN) from "objected or restricted" (BLOCKED, AUT-3688).
 */
@Injectable()
export class GewaehrleistungDueContactService {
  constructor(private readonly customerConsent: CustomerConsentService) {}

  async withPhoneConsent<
    T extends { customer_id: string; site?: { id: string } | null },
  >(
    tenantId: string,
    rows: T[],
  ): Promise<
    Array<
      T & {
        phone_consent_allowed: boolean;
        phone_contact: PhoneContactState;
      }
    >
  > {
    const states = await this.customerConsent.loadPhoneContactStateBySite(
      tenantId,
      rows.map((row) => ({
        customerId: row.customer_id,
        siteId: row.site?.id ?? null,
      })),
    );
    return rows.map((row, index) => ({
      ...row,
      phone_consent_allowed: states[index] === 'GRANTED',
      phone_contact: states[index],
    }));
  }
}
