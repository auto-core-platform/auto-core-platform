import { Inject, Injectable } from '@nestjs/common';
import {
  NotificationChannel,
  NotificationEventType,
  NotificationRecipientKind,
} from '@prisma/client';
import { NotificationCloudTasksService } from '../notifications/notification-cloud-tasks.service.js';
import { NotificationOutboxService } from '../notifications/notification-outbox.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { joinAddress } from './online-booking-notification.service.js';
import { renderOnlineBookingOtpEmail } from './online-booking-emails.js';
import {
  OnlineBookingOtpDelivery,
  type OnlineBookingOtpMessage,
} from './online-booking-otp.js';
import { OTP_VALIDITY_MS } from './online-booking.constants.js';

/**
 * Mails the confirmation code through the notification outbox (AUT-1876, ADR-0041 §4.2). One row per mail: the
 * occurrence is the request id (plus the resend number from AUT-2331), so a repeated delivery finds its row. The code lives only in the mail text of
 * that row; the payload carries the request id and nothing is logged.
 */
@Injectable()
export class OutboxOnlineBookingOtpDelivery extends OnlineBookingOtpDelivery {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(NotificationOutboxService)
    private readonly outbox: NotificationOutboxService,
    @Inject(NotificationCloudTasksService)
    private readonly wakeUps: NotificationCloudTasksService,
  ) {
    super();
  }

  async deliver(message: OnlineBookingOtpMessage): Promise<void> {
    const site = await this.prisma.site.findFirst({
      where: { id: message.siteId, tenant_id: message.tenantId },
      select: {
        address_street: true,
        address_zip: true,
        address_city: true,
        legal_entity: {
          select: {
            name: true,
            email: true,
            phone: true,
            address_street: true,
            address_zip: true,
            address_city: true,
          },
        },
      },
    });
    if (!site) {
      throw new Error('Online booking site not found for the code mail');
    }
    const draft = renderOnlineBookingOtpEmail({
      recipientEmail: message.email,
      locale: message.locale === 'en' ? 'en' : 'de',
      workshop: {
        name: site.legal_entity.name,
        address:
          joinAddress([
            site.address_street,
            site.address_zip,
            site.address_city,
          ]) ??
          joinAddress([
            site.legal_entity.address_street,
            site.legal_entity.address_zip,
            site.legal_entity.address_city,
          ]),
        phone: site.legal_entity.phone,
        replyToEmail: site.legal_entity.email,
      },
      code: message.code,
      validityMinutes: Math.round(OTP_VALIDITY_MS / 60_000),
    });
    const enqueued = await this.prisma.$transaction((tx) =>
      this.outbox.enqueueInTx(tx, {
        tenantId: message.tenantId,
        eventType: NotificationEventType.ONLINE_BOOKING_OTP,
        occurrenceId: message.sequence
          ? `${message.requestId}:${message.sequence}`
          : message.requestId,
        channel: NotificationChannel.EMAIL,
        recipientKind: NotificationRecipientKind.CUSTOMER,
        recipientKey: `online-booking-request:${message.requestId}`,
        sourceEntityType: 'WorkshopBookingRequest',
        sourceEntityId: message.requestId,
        email: draft,
        payload: { request_id: message.requestId },
      }),
    );
    if (enqueued.blocked) {
      throw new Error('The confirmation code mail was blocked');
    }
    if (enqueued.created) {
      await this.wakeUps
        .enqueueWakeUp({ outboxId: enqueued.id, tenantId: message.tenantId })
        .catch(() => undefined);
    }
  }
}
