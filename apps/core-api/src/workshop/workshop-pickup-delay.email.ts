import { resolveCustomerDocumentLanguage } from '../common/i18n/customer-document-language.js';
import type { DisplayLanguage } from '../common/i18n/display-language.js';
import { buildEmailGreeting } from '../customer/customer-salutation.js';
import { renderPickupDelayedEmail } from '../notifications/templates/customer-email-templates.js';
import { computeSellerReadiness } from '../site/legal-entity-readiness.js';
import type { LegalEntitySellerRecord } from '../site/legal-entity-seller.validation.js';
import {
  resolveCustomerEmailRecipient,
  type ReadyEmailCustomerInput,
} from './workshop-order-ready-customer-email.js';

/** The "new pickup time" email, or null while address, vehicle or seller details do not allow one. */
export function buildPickupDelayEmail(input: {
  orderNumber: string;
  customer: ReadyEmailCustomerInput['customer'];
  vehicle: { make: string; model: string };
  sellerEntity: LegalEntitySellerRecord | null;
  tenantDefaultLocale: DisplayLanguage;
  pickupAt: Date;
}) {
  const recipient = resolveCustomerEmailRecipient(input.customer);
  const make = input.vehicle.make.trim();
  const model = input.vehicle.model.trim();
  const seller = input.sellerEntity;
  if (
    !recipient.ok ||
    !seller ||
    !computeSellerReadiness(seller).isReady ||
    make === '' ||
    model === ''
  ) {
    return null;
  }
  const documentLocale = resolveCustomerDocumentLanguage(
    { preferred_language: recipient.customer.preferred_language ?? null },
    input.tenantDefaultLocale,
  );
  return renderPickupDelayedEmail({
    recipientEmail: recipient.recipientEmail,
    senderName: seller.name,
    orderNumber: input.orderNumber,
    vehicleLabel: `${make} ${model}`,
    pickupAt: input.pickupAt,
    documentLocale,
    greeting: buildEmailGreeting(recipient.customer, documentLocale),
  });
}
