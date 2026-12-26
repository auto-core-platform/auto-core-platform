import { UnprocessableEntityException } from '@nestjs/common';
import { WorkshopBookingRequestStatus, type Prisma } from '@prisma/client';
import { effectiveBringAt } from './workshop-bring-time.js';
import { isPlainEmailAddress } from '../notifications/email/email-address.js';
import type {
  OnlineBookingEmailResult,
  OnlineBookingNotificationService,
} from '../online-booking/online-booking-notification.service.js';

export interface CancelNoticeScope {
  tenantId: string;
  siteId: string;
  orderId: string;
}

export interface CancelNoticeRecipient {
  requestId: string;
  email: string;
  startAt: Date;
}

/**
 * Who got a confirmation for the appointment of this order (AUT-3784): the request the order was created from, else
 * the latest request that was added to it. Null when the appointment is over or nobody was confirmed by mail.
 */
export async function findCancelNoticeRecipient(
  db: Pick<
    Prisma.TransactionClient,
    'workshopOrder' | 'workshopBookingRequest'
  >,
  { tenantId, siteId, orderId }: CancelNoticeScope,
  now: Date = new Date(),
): Promise<CancelNoticeRecipient | null> {
  const order = await db.workshopOrder.findFirst({
    where: { id: orderId, tenant_id: tenantId, site_id: siteId },
    select: {
      scheduled_start_at: true,
      bring_at: true,
      online_booking_request_id: true,
    },
  });
  const startAt = order?.scheduled_start_at;
  if (!order || !startAt || startAt <= now) return null;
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
  if (!request || !isPlainEmailAddress(email)) return null;
  return {
    requestId: request.id,
    email,
    // AUT-4622: the mail names the time the customer was told.
    startAt: effectiveBringAt({ ...order, scheduled_start_at: startAt }),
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
): Promise<OnlineBookingEmailResult> {
  const recipient = await findCancelNoticeRecipient(tx, scope);
  const result = recipient
    ? await notifications.enqueueCancelledInTx(tx, {
        ...scope,
        requestId: recipient.requestId,
        startAt: recipient.startAt,
        note: message,
      })
    : null;
  if (result?.status !== 'queued') {
    throw new UnprocessableEntityException({
      code: 'WORKSHOP_CANCEL_NOTICE_UNAVAILABLE',
      message:
        'The customer cannot be emailed about this cancellation. Cancel without the email and call the customer.',
    });
  }
  return result;
}
