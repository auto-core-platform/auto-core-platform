import { UnprocessableEntityException } from '@nestjs/common';
import { resolveCustomerDocumentLanguage } from '../common/i18n/customer-document-language.js';
import type { DisplayLanguage } from '../common/i18n/display-language.js';
import type { EmailDraft } from '../notifications/notification-outbox.email-columns.js';
import { renderAppointmentRescheduledEmail } from '../notifications/templates/customer-email-templates.js';
import { computeSellerReadiness } from '../site/legal-entity-readiness.js';
import type { LegalEntitySellerRecord } from '../site/legal-entity-seller.validation.js';
import {
  resolveCustomerEmailRecipient,
  type ReadyEmailCustomerInput,
} from './workshop-order-ready-customer-email.js';
import {
  appointmentCalendar,
  appointmentDetails,
  appointmentGreeting,
  formatAppointmentLabel,
  workshopAddress,
  type AppointmentVisit,
} from './workshop-appointment-mail.js';

export interface RescheduleNoticeEmailInput {
  order: {
    order_number: string;
    customer: ReadyEmailCustomerInput['customer'];
    vehicle: AppointmentVisit['vehicle'];
    scheduled_end_at?: Date | null;
    pickup_promised_at?: Date | null;
  };
  visit: AppointmentVisit;
  site: {
    timezone: string;
    address_street?: string | null;
    address_zip?: string | null;
    address_city?: string | null;
  };
  sellerEntity: (LegalEntitySellerRecord & { id: string }) | null;
  tenantDefaultLocale: DisplayLanguage;
  previousStart: Date;
  newStart: Date;
  now?: Date;
}

export interface RescheduleNoticeEmail {
  draft: EmailDraft;
  customerId: string;
  legalEntityId: string;
}

export const RESCHEDULE_NOTICE_EMAIL_BLOCKS = [
  'NO_CUSTOMER',
  'NO_CONSENT',
  'CONSENT_WITHDRAWN',
  'PROCESSING_RESTRICTED',
  'NO_ADDRESS',
  'INVALID_ADDRESS',
  'VEHICLE_INCOMPLETE',
  'WORKSHOP_INCOMPLETE',
] as const;
export type RescheduleNoticeEmailBlock =
  (typeof RESCHEDULE_NOTICE_EMAIL_BLOCKS)[number];

/** Why "E-Mail senden" would be refused, as exact as the dialog can name it; null when the mail can be built. */
export function rescheduleNoticeEmailBlock(
  order: RescheduleNoticeEmailInput['order'],
  sellerEntity: RescheduleNoticeEmailInput['sellerEntity'],
): RescheduleNoticeEmailBlock | null {
  const recipient = resolveCustomerEmailRecipient(order.customer);
  if (!order.customer) return 'NO_CUSTOMER';
  if (!order.customer.email?.trim()) return 'NO_ADDRESS';
  if (!recipient.ok) {
    return recipient.code === 'READY_EMAIL_INVALID'
      ? 'INVALID_ADDRESS'
      : 'NO_CONSENT';
  }
  if (order.vehicle.make.trim() === '' || order.vehicle.model.trim() === '') {
    return 'VEHICLE_INCOMPLETE';
  }
  if (!sellerEntity || !computeSellerReadiness(sellerEntity).isReady) {
    return 'WORKSHOP_INCOMPLETE';
  }
  return null;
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
  if (
    !recipient.ok ||
    !sellerEntity ||
    rescheduleNoticeEmailBlock(order, sellerEntity) !== null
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
  const { visit, site, previousStart, newStart } = input;
  const workshop = {
    name: sellerEntity.name,
    address: workshopAddress(site, sellerEntity),
    phone: sellerEntity.phone ?? null,
  };
  const label = (at: Date) =>
    formatAppointmentLabel(at, site.timezone, documentLocale, visit.keyDrop);
  const pickup = holdingPickup(order);
  return {
    customerId: recipient.customer.id,
    legalEntityId: sellerEntity.id,
    draft: renderAppointmentRescheduledEmail({
      recipientEmail: recipient.recipientEmail,
      senderName: sellerEntity.name,
      orderNumber: order.order_number,
      details: appointmentDetails(visit, workshop),
      previousLabel: label(previousStart),
      newLabel: label(newStart),
      pickupLabel:
        pickup && formatAppointmentLabel(pickup, site.timezone, documentLocale),
      calendar: appointmentCalendar({
        visit,
        workshop,
        startAt: newStart,
        locale: documentLocale,
        now: input.now ?? new Date(),
      }),
      documentLocale,
      greeting: appointmentGreeting(recipient.customer, documentLocale),
    }),
  };
}
