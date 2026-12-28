import { Injectable } from '@nestjs/common';
import { CustomerConsentService } from '../../customer-consent/customer-consent.service.js';
import { CustomerContactHintService } from '../../customer-consent/customer-contact-hint.service.js';
import type { CustomerContactHintDto } from '../../customer-consent/dto/customer-contact-hint.dto.js';

/**
 * Adds the call permission to Gewährleistung-due rows (AUT-1765): `phone_consent_allowed` is false without an active
 * phone consent or when the customer is contact-blocked, so the list can warn before anyone calls.
 * `customer_hint` adds the customer block and the contact ban (AUT-3681).
 */
@Injectable()
export class GewaehrleistungDueContactService {
  constructor(
    private readonly customerConsent: CustomerConsentService,
    private readonly contactHints: CustomerContactHintService,
  ) {}

  async withPhoneConsent<
    T extends { customer_id: string; site?: { id: string } | null },
  >(
    tenantId: string,
    rows: T[],
  ): Promise<
    Array<
      T & {
        phone_consent_allowed: boolean;
        customer_hint: CustomerContactHintDto | null;
      }
    >
  > {
    const contactRows = rows.map((row) => ({
      customerId: row.customer_id,
      siteId: row.site?.id ?? null,
    }));
    const [allowed, hints] = await Promise.all([
      this.customerConsent.loadPhoneConsentBySite(tenantId, contactRows),
      this.contactHints.loadHints(tenantId, contactRows),
    ]);
    return rows.map((row, index) => ({
      ...row,
      phone_consent_allowed: allowed[index],
      customer_hint: hints[index],
    }));
  }
}
