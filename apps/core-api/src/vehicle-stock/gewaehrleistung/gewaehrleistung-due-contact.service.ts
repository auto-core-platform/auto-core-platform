import { Injectable } from '@nestjs/common';
import type { PhoneContactState } from '../../customer-consent/phone-call-permission.js';
import { CustomerConsentService } from '../../customer-consent/customer-consent.service.js';
import { CustomerContactHintService } from '../../customer-consent/customer-contact-hint.service.js';
import { withCanonicalPhones } from '../../customer/customer-phones.js';
import type { CustomerContactHintDto } from '../../customer-consent/dto/customer-contact-hint.dto.js';

/**
 * Adds the call permission to Gewährleistung-due rows (AUT-1765): `phone_consent_allowed` is false without an active
 * phone consent or when the customer is contact-blocked, so the list can warn before anyone calls. `phone_contact`
 * tells "never asked" (UNKNOWN) from "objected or restricted" (BLOCKED, AUT-3688). `customer_hint` adds the
 * customer block and the contact ban (AUT-3681).
 */
@Injectable()
export class GewaehrleistungDueContactService {
  constructor(
    private readonly customerConsent: CustomerConsentService,
    private readonly contactHints: CustomerContactHintService,
  ) {}

  async withPhoneConsent<
    T extends {
      customer_id: string;
      site?: { id: string } | null;
      customer?: { further_phones?: unknown } | null;
    },
  >(
    tenantId: string,
    rows: T[],
  ): Promise<
    Array<
      T & {
        phone_consent_allowed: boolean;
        phone_contact: PhoneContactState;
        customer_hint: CustomerContactHintDto | null;
      }
    >
  > {
    const contactRows = rows.map((row) => ({
      customerId: row.customer_id,
      siteId: row.site?.id ?? null,
    }));
    const [states, hints] = await Promise.all([
      this.customerConsent.loadPhoneContactStateBySite(tenantId, contactRows),
      this.contactHints.loadHints(tenantId, contactRows),
    ]);
    return rows.map((row, index) => ({
      ...row,
      ...(row.customer && { customer: withCanonicalPhones(row.customer) }),
      phone_consent_allowed: states[index] === 'GRANTED',
      phone_contact: states[index],
      customer_hint: hints[index],
    }));
  }
}
