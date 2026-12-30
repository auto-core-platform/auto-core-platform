import { UnprocessableEntityException } from '@nestjs/common';
import {
  NotificationChannel,
  NotificationEventType,
  NotificationRecipientKind,
  type Prisma,
  WorkshopBookingRequestStatus,
  WorkshopOrderStatus,
} from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { resolveCustomerDocumentLanguage } from '../common/i18n/customer-document-language.js';
import { isPlainEmailAddress } from '../notifications/email/email-address.js';
import type { NotificationOutboxService } from '../notifications/notification-outbox.service.js';
import { renderAppointmentCancelledEmail } from '../notifications/templates/customer-email-templates.js';
import type {
  OnlineBookingEmailResult,
  OnlineBookingNotificationService,
} from '../online-booking/online-booking-notification.service.js';
import {
  APPOINTMENT_ORDER_SELECT,
  appointmentVisit,
  loadAppointmentSeller,
} from './workshop-appointment-mail.load.js';
import {
  appointmentDetails,
  appointmentGreeting,
  formatAppointmentLabel,
} from './workshop-appointment-mail.js';
import { effectiveBringAt } from './workshop-bring-time.js';
import { resolveCustomerEmailRecipient } from './workshop-order-ready-customer-email.js';

export interface CancelNoticeScope {
  tenantId: string;
  siteId: string;
  orderId: string;
  /** Set inside the cancel transaction, where the order already reads CANCELLED. */
  statusBefore?: WorkshopOrderStatus;
}

export type CancelNoticeRecipient =
  /** Confirmed online booking (AUT-3784): the address the confirmation went to. */
  | { kind: 'BOOKING'; requestId: string; email: string; startAt: Date }
  /** Any other planned appointment (AUT-4148); no email means the customer has to be called. */
  | { kind: 'CUSTOMER'; email: string | null; startAt: Date };

/**
 * Who has to hear that the appointment of this order is off: the confirmed online request the order was created
 * from, else the latest request that was added to it (AUT-3784), else the customer of a scheduled order (AUT-4148).
 * Null when the appointment is over or nobody is waiting for it.
 */
export async function findCancelNoticeRecipient(
  db: Pick<
    Prisma.TransactionClient,
    'workshopOrder' | 'workshopBookingRequest'
  >,
  { tenantId, siteId, orderId, statusBefore }: CancelNoticeScope,
  now: Date = new Date(),
): Promise<CancelNoticeRecipient | null> {
  const order = await db.workshopOrder.findFirst({
    where: { id: orderId, tenant_id: tenantId, site_id: siteId },
    select: {
      status: true,
      scheduled_start_at: true,
      bring_at: true,
      online_booking_request_id: true,
      customer: { select: APPOINTMENT_ORDER_SELECT.customer.select },
    },
  });
  const startAt = order?.scheduled_start_at;
  if (!order || !startAt || startAt <= now) return null;
  // AUT-4622: the mail names the time the customer was told.
  const toldAt = effectiveBringAt({ ...order, scheduled_start_at: startAt });
  const confirmed = {
    tenant_id: tenantId,
    site_id: siteId,
    status: WorkshopBookingRequestStatus.ACCEPTED,
    verified_at: { not: null },
  };
  const select = { id: true, email: true };
  const origin = order.online_booking_request_id
    ? await db.workshopBookingRequest.findFirst({
        where: { ...confirmed, id: order.online_booking_request_id },
        select,
      })
    : null;
  const request =
    origin ??
    (await db.workshopBookingRequest.findFirst({
      where: { ...confirmed, attached_order_id: orderId },
      orderBy: [{ decided_at: 'desc' }, { id: 'desc' }],
      select,
    }));
  const email = request?.email.trim() ?? '';
  if (request && isPlainEmailAddress(email)) {
    return { kind: 'BOOKING', requestId: request.id, email, startAt: toldAt };
  }
  // A checked-in customer brought the car and knows; only a planned appointment is called off.
  const status = statusBefore ?? order.status;
  if (status !== WorkshopOrderStatus.SCHEDULED || !order.customer) {
    return null;
  }
  const recipient = resolveCustomerEmailRecipient(order.customer);
  return {
    kind: 'CUSTOMER',
    email: recipient.ok ? recipient.recipientEmail : null,
    startAt: toldAt,
  };
}

/**
 * Writes the cancellation mail inside the cancel transaction. When it cannot be written the whole cancel is refused,
 * so staff never believe the customer was told.
 */
export async function queueCancelNoticeInTx(
  tx: Prisma.TransactionClient,
  notifications: Pick<OnlineBookingNotificationService, 'enqueueCancelledInTx'>,
  scope: CancelNoticeScope,
  message: string | undefined,
  customerMail?: CustomerCancelMail,
): Promise<OnlineBookingEmailResult> {
  const recipient = await findCancelNoticeRecipient(tx, scope);
  let result: OnlineBookingEmailResult | null = null;
  if (recipient?.kind === 'BOOKING') {
    result = await notifications.enqueueCancelledInTx(tx, {
      tenantId: scope.tenantId,
      siteId: scope.siteId,
      orderId: scope.orderId,
      requestId: recipient.requestId,
      startAt: recipient.startAt,
      note: message,
    });
  } else if (recipient?.email && customerMail) {
    result = await queueCustomerCancelMailInTx(tx, customerMail, scope, {
      startAt: recipient.startAt,
      note: message,
    });
  }
  if (result?.status !== 'queued') {
    throw new UnprocessableEntityException({
      code: 'WORKSHOP_CANCEL_NOTICE_UNAVAILABLE',
      message:
        'The customer cannot be emailed about this cancellation. Cancel without the email and call the customer.',
    });
  }
  return result;
}

export interface CustomerCancelMail {
  outbox: Pick<NotificationOutboxService, 'enqueueInTx'>;
  actorUserId: string | null;
}

/** The mail to the customer of the order (AUT-4148); null when it cannot be built or contact is withdrawn. */
async function queueCustomerCancelMailInTx(
  tx: Prisma.TransactionClient,
  { outbox, actorUserId }: CustomerCancelMail,
  { tenantId, siteId, orderId }: CancelNoticeScope,
  { startAt, note }: { startAt: Date; note: string | undefined },
): Promise<OnlineBookingEmailResult | null> {
  const order = await tx.workshopOrder.findFirst({
    where: { id: orderId, tenant_id: tenantId, site_id: siteId },
    select: APPOINTMENT_ORDER_SELECT,
  });
  const seller = await loadAppointmentSeller(tx, { tenantId, siteId });
  if (!order || !seller) return null;
  const recipient = resolveCustomerEmailRecipient(order.customer);
  const visit = appointmentVisit(order);
  if (
    !recipient.ok ||
    !visit.vehicle.make.trim() ||
    !visit.vehicle.model.trim()
  ) {
    return null;
  }
  const documentLocale = resolveCustomerDocumentLanguage(
    { preferred_language: recipient.customer.preferred_language ?? null },
    seller.locale,
  );
  const enqueued = await outbox.enqueueInTx(
    tx,
    {
      tenantId,
      eventType: NotificationEventType.WORKSHOP_APPOINTMENT_CANCELLED,
      // A reopened and again cancelled order tells the customer again.
      occurrenceId: randomUUID(),
      channel: NotificationChannel.EMAIL,
      recipientKind: NotificationRecipientKind.CUSTOMER,
      recipientKey: `customer:${recipient.customer.id}`,
      workshopOrderId: orderId,
      sourceEntityType: 'WorkshopOrder',
      sourceEntityId: orderId,
      consentPurpose: 'ORDER_COMMUNICATION',
      controllerLegalEntityId: seller.legalEntityId,
      email: renderAppointmentCancelledEmail({
        recipientEmail: recipient.recipientEmail,
        senderName: seller.workshop.name,
        orderNumber: order.order_number,
        details: appointmentDetails(visit, seller.workshop),
        appointmentLabel: formatAppointmentLabel(
          startAt,
          seller.timeZone,
          documentLocale,
          visit.keyDrop,
        ),
        note,
        documentLocale,
        greeting: appointmentGreeting(recipient.customer, documentLocale),
      }),
      payload: {
        customer_id: recipient.customer.id,
        ...(actorUserId ? { actor_user_id: actorUserId } : {}),
      },
    },
    new Date(),
  );
  if (enqueued.blocked) return null;
  return { status: 'queued', outboxId: enqueued.id, created: true };
}
