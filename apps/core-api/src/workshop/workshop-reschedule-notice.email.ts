import { UnprocessableEntityException } from '@nestjs/common';
import { resolveCustomerDocumentLanguage } from '../common/i18n/customer-document-language.js';
import type { DisplayLanguage } from '../common/i18n/display-language.js';
import { buildEmailGreeting } from '../customer/customer-salutation.js';
import type { EmailDraft } from '../notifications/notification-outbox.email-columns.js';
import { renderAppointmentRescheduledEmail } from '../notifications/templates/customer-email-templates.js';
import { computeSellerReadiness } from '../site/legal-entity-readiness.js';
import type { LegalEntitySellerRecord } from '../site/legal-entity-seller.validation.js';
import {
  resolveCustomerEmailRecipient,
  type ReadyEmailCustomerInput,
} from './workshop-order-ready-customer-email.js';

export interface RescheduleNoticeEmailInput {
  order: {
    order_number: string;
    customer: ReadyEmailCustomerInput['customer'];
    vehicle: { make: string; model: string };
    scheduled_end_at?: Date | null;
    pickup_promised_at?: Date | null;
  };
  sellerEntity: (LegalEntitySellerRecord & { id: string }) | null;
  tenantDefaultLocale: DisplayLanguage;
  previousStart: Date;
  newStart: Date;
}

export interface RescheduleNoticeEmail {
  draft: EmailDraft;
  customerId: string;
  legalEntityId: string;
}

/** The promised pickup to name, unless it lies before the end of the appointment and so no longer holds. */
function holdingPickup(
  order: RescheduleNoticeEmailInput['order'],
): Date | undefined {
  const { pickup_promised_at: pickup, scheduled_end_at: end } = order;
  return pickup && end && pickup >= end ? pickup : undefined;
}

/**
 * The email that tells a customer their appointment moved. Refuses with 422 while the address is not confirmed or
 * plain, the vehicle or the seller details are incomplete: nothing is queued then and the case stays open.
 */
export function buildRescheduleNoticeEmail(
  input: RescheduleNoticeEmailInput,
): RescheduleNoticeEmail {
  const { order, sellerEntity } = input;
  const recipient = resolveCustomerEmailRecipient(order.customer);
  const make = order.vehicle.make.trim();
  const model = order.vehicle.model.trim();
  if (
    !recipient.ok ||
    !sellerEntity ||
    !computeSellerReadiness(sellerEntity).isReady ||
    make === '' ||
    model === ''
  ) {
    throw new UnprocessableEntityException({
      code: 'RESCHEDULE_NOTICE_EMAIL_BLOCKED',
      message:
        'The customer cannot be emailed: the contact details or the workshop details are incomplete.',
      reason: recipient.ok ? 'INCOMPLETE' : recipient.code,
    });
  }
  const documentLocale = resolveCustomerDocumentLanguage(
    { preferred_language: recipient.customer.preferred_language ?? null },
    input.tenantDefaultLocale,
  );
  return {
    customerId: recipient.customer.id,
    legalEntityId: sellerEntity.id,
    draft: renderAppointmentRescheduledEmail({
      recipientEmail: recipient.recipientEmail,
      senderName: sellerEntity.name,
      orderNumber: order.order_number,
      vehicleLabel: `${make} ${model}`,
      previousStart: input.previousStart,
      newStart: input.newStart,
      pickupAt: holdingPickup(order),
      documentLocale,
      greeting: buildEmailGreeting(recipient.customer, documentLocale),
    }),
  };
}
