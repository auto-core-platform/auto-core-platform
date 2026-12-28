import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  NotificationChannel,
  NotificationEventType,
  NotificationRecipientKind,
  WorkshopBookingRequestStatus,
  type Prisma,
} from '@prisma/client';
import { ERASED_BOOKING_EMAIL } from '../custom-fields/customer-erasure-residue.js';
import { NotificationCloudTasksService } from '../notifications/notification-cloud-tasks.service.js';
import { NotificationOutboxService } from '../notifications/notification-outbox.service.js';
import { isPlainEmailAddress } from '../notifications/email/email-address.js';
import type { EmailDraft } from '../notifications/notification-outbox.email-columns.js';
import {
  renderOnlineBookingAcceptedEmail,
  renderOnlineBookingCancelledEmail,
  renderOnlineBookingReceivedEmail,
  renderOnlineBookingRejectedEmail,
  type AttachedOrderTimes,
  type OnlineBookingRejectionReason,
} from './online-booking-emails.js';

type SkipReason =
  | 'FLAG_OFF'
  | 'NOT_FOUND'
  | 'NOT_VERIFIED'
  | 'WRONG_STATUS'
  | 'NO_RECIPIENT'
  | 'NOT_BUILDABLE';

export type OnlineBookingEmailResult =
  | { status: 'queued'; outboxId: string; created: boolean }
  | { status: 'skipped'; reason: SkipReason };

const REQUEST_SELECT = {
  id: true,
  status: true,
  verified_at: true,
  email: true,
  customer_name: true,
  plate: true,
  locale: true,
  scheduled_start_at: true,
  requested_start_at: true,
  hold_expires_at: true,
  appointment_type: { select: { name: true } },
  site: {
    select: {
      timezone: true,
      address_street: true,
      address_zip: true,
      address_city: true,
      legal_entity: {
        select: {
          id: true,
          name: true,
          email: true,
          phone: true,
          address_street: true,
          address_zip: true,
          address_city: true,
        },
      },
    },
  },
} satisfies Prisma.WorkshopBookingRequestSelect;

type RequestRow = Prisma.WorkshopBookingRequestGetPayload<{
  select: typeof REQUEST_SELECT;
}>;

export function joinAddress(parts: Array<string | null>): string | null {
  const [street, zip, city] = parts.map((part) => part?.trim() ?? '');
  const place = [zip, city].filter(Boolean).join(' ');
  const line = [street, place].filter(Boolean).join(', ');
  return line === '' ? null : line;
}

function requesterFacts(row: RequestRow) {
  return { name: row.customer_name, plate: row.plate };
}

function workshopFacts(row: RequestRow) {
  const { site } = row;
  const entity = site.legal_entity;
  return {
    name: entity.name,
    address:
      joinAddress([site.address_street, site.address_zip, site.address_city]) ??
      joinAddress([
        entity.address_street,
        entity.address_zip,
        entity.address_city,
      ]),
    phone: entity.phone,
    replyToEmail: entity.email,
  };
}

/**
 * Customer mails of an online booking request (ADR-0041 §8, AUT-1155). The verify, accept, reject and expiry paths
 * call these inside the transaction of their guarded status change, so the outbox row exists if and only
 * if the change committed, and wake the worker after the commit with {@link wakeUp}. One row per request and event:
 * a retried accept finds the first row. Email only, no marketing; the recipient key carries no personal data.
 */
@Injectable()
export class OnlineBookingNotificationService {
  private readonly logger = new Logger(OnlineBookingNotificationService.name);

  constructor(
    @Inject(NotificationOutboxService)
    private readonly outbox: NotificationOutboxService,
    @Inject(NotificationCloudTasksService)
    private readonly wakeUps: NotificationCloudTasksService,
  ) {}

  /** AUT-3803: the request is `HELD`, so the code was just verified and the workshop has not answered yet. */
  async enqueueReceivedInTx(
    tx: Prisma.TransactionClient,
    input: { tenantId: string; siteId: string; requestId: string },
  ): Promise<OnlineBookingEmailResult> {
    return this.enqueueInTx(tx, input, {
      eventType: NotificationEventType.ONLINE_BOOKING_RECEIVED,
      statuses: [WorkshopBookingRequestStatus.HELD],
      render: (row, locale, recipient) =>
        row.scheduled_start_at && row.hold_expires_at
          ? renderOnlineBookingReceivedEmail({
              recipientEmail: recipient,
              locale,
              workshop: workshopFacts(row),
              customer: requesterFacts(row),
              appointmentTypeName: row.appointment_type.name,
              requestedAt: row.scheduled_start_at,
              answerBy: row.hold_expires_at,
              timeZone: row.site.timezone,
            })
          : null,
    });
  }

  /** The request is `ACCEPTED` and was verified by OTP; its time is the one staff finally confirmed. */
  async enqueueAcceptedInTx(
    tx: Prisma.TransactionClient,
    input: {
      tenantId: string;
      siteId: string;
      requestId: string;
      /** Set when added to an existing order: the mail names its appointment and drops the wished time. */
      attached?: AttachedOrderTimes;
      /** AUT-4622: when the car is brought, if that is not the confirmed start. */
      bringAt?: Date;
    },
  ): Promise<OnlineBookingEmailResult> {
    return this.enqueueInTx(tx, input, {
      eventType: NotificationEventType.ONLINE_BOOKING_ACCEPTED,
      statuses: [WorkshopBookingRequestStatus.ACCEPTED],
      render: (row, locale, recipient) => {
        const facts = {
          recipientEmail: recipient,
          locale,
          workshop: workshopFacts(row),
          customer: requesterFacts(row),
          appointmentTypeName: row.appointment_type.name,
          timeZone: row.site.timezone,
        };
        if (input.attached) {
          return renderOnlineBookingAcceptedEmail({
            ...facts,
            attached: input.attached,
          });
        }
        const startAt = input.bringAt ?? row.scheduled_start_at;
        return startAt
          ? renderOnlineBookingAcceptedEmail({
              ...facts,
              startAt,
              requestedStartAt: row.requested_start_at,
            })
          : null;
      },
    });
  }

  /**
   * The request is `REJECTED` (staff) or `EXPIRED` after verification (hold TTL, flag off, site unpublished). Requests
   * that never passed the OTP get nothing. With the flag off only the closing notice `ONLINE_BOOKING_DISABLED` goes out.
   */
  async enqueueRejectedInTx(
    tx: Prisma.TransactionClient,
    input: {
      tenantId: string;
      siteId: string;
      requestId: string;
      reason: OnlineBookingRejectionReason;
      note?: string;
    },
  ): Promise<OnlineBookingEmailResult> {
    return this.enqueueInTx(tx, input, {
      eventType: NotificationEventType.ONLINE_BOOKING_REJECTED,
      statuses: [
        WorkshopBookingRequestStatus.REJECTED,
        WorkshopBookingRequestStatus.EXPIRED,
      ],
      allowWhenFlagOff: input.reason === 'ONLINE_BOOKING_DISABLED',
      render: (row, locale, recipient) =>
        renderOnlineBookingRejectedEmail({
          recipientEmail: recipient,
          locale,
          workshop: workshopFacts(row),
          customer: requesterFacts(row),
          appointmentTypeName: row.appointment_type.name,
          requestedAt: row.requested_start_at ?? row.scheduled_start_at,
          timeZone: row.site.timezone,
          reason: input.reason,
          note: input.note,
        }),
      payload: { reason: input.reason },
    });
  }

  /**
   * AUT-3784: staff cancelled the order that came from this accepted request. Sent even with online booking switched
   * off: the customer holds a confirmation for an appointment that no longer exists.
   */
  async enqueueCancelledInTx(
    tx: Prisma.TransactionClient,
    input: {
      tenantId: string;
      siteId: string;
      requestId: string;
      orderId: string;
      startAt: Date;
      note?: string;
    },
  ): Promise<OnlineBookingEmailResult> {
    return this.enqueueInTx(tx, input, {
      eventType: NotificationEventType.WORKSHOP_APPOINTMENT_CANCELLED,
      statuses: [WorkshopBookingRequestStatus.ACCEPTED],
      allowWhenFlagOff: true,
      workshopOrderId: input.orderId,
      render: (row, locale, recipient) =>
        renderOnlineBookingCancelledEmail({
          recipientEmail: recipient,
          locale,
          workshop: workshopFacts(row),
          appointmentTypeName: row.appointment_type.name,
          startAt: input.startAt,
          timeZone: row.site.timezone,
          note: input.note,
        }),
    });
  }

  /** Wakes the sender worker for a newly written row. Call it after the transaction committed. */
  async wakeUp(result: OnlineBookingEmailResult, tenantId: string) {
    if (result.status !== 'queued' || !result.created) return;
    await this.wakeUps
      .enqueueWakeUp({ outboxId: result.outboxId, tenantId })
      .catch(() => undefined);
  }

  private async enqueueInTx(
    tx: Prisma.TransactionClient,
    input: { tenantId: string; siteId: string; requestId: string },
    spec: {
      eventType: NotificationEventType;
      statuses: WorkshopBookingRequestStatus[];
      allowWhenFlagOff?: boolean;
      render: (
        row: RequestRow,
        locale: 'de' | 'en',
        recipient: string,
      ) => EmailDraft | null;
      payload?: Prisma.InputJsonObject;
      workshopOrderId?: string;
    },
  ): Promise<OnlineBookingEmailResult> {
    const eligible = await this.loadEligibleRequest(tx, input, spec);
    if ('skipped' in eligible) return eligible.skipped;
    const { row, recipient } = eligible;
    const draft = this.tryRender(input, () =>
      spec.render(row, row.locale === 'en' ? 'en' : 'de', recipient),
    );
    if (!draft) return { status: 'skipped', reason: 'NOT_BUILDABLE' };
    const enqueued = await this.outbox.enqueueInTx(tx, {
      tenantId: input.tenantId,
      eventType: spec.eventType,
      occurrenceId: row.id,
      channel: NotificationChannel.EMAIL,
      recipientKind: NotificationRecipientKind.CUSTOMER,
      recipientKey: `online-booking-request:${row.id}`,
      sourceEntityType: 'WorkshopBookingRequest',
      sourceEntityId: row.id,
      workshopOrderId: spec.workshopOrderId,
      email: draft,
      payload: { request_id: row.id, ...spec.payload },
    });
    if (enqueued.blocked) return { status: 'skipped', reason: 'NO_RECIPIENT' };
    return {
      status: 'queued',
      outboxId: enqueued.id,
      created: enqueued.created,
    };
  }

  private async loadEligibleRequest(
    tx: Prisma.TransactionClient,
    input: { tenantId: string; siteId: string; requestId: string },
    spec: {
      statuses: WorkshopBookingRequestStatus[];
      allowWhenFlagOff?: boolean;
    },
  ): Promise<
    | { row: RequestRow; recipient: string }
    | { skipped: OnlineBookingEmailResult }
  > {
    const skip = (reason: SkipReason) => ({
      skipped: { status: 'skipped', reason } as const,
    });
    const tenant = await tx.tenant.findFirst({
      where: { id: input.tenantId },
      select: { online_booking_enabled: true },
    });
    if (!tenant?.online_booking_enabled && !spec.allowWhenFlagOff) {
      return skip('FLAG_OFF');
    }
    const row = await tx.workshopBookingRequest.findFirst({
      where: {
        id: input.requestId,
        tenant_id: input.tenantId,
        site_id: input.siteId,
      },
      select: REQUEST_SELECT,
    });
    if (!row) return skip('NOT_FOUND');
    if (!row.verified_at) return skip('NOT_VERIFIED');
    if (!spec.statuses.includes(row.status)) {
      return skip('WRONG_STATUS');
    }
    const recipient = row.email.trim();
    // An anonymised request (retention or erasure) has nobody left to write to.
    if (recipient === ERASED_BOOKING_EMAIL || !isPlainEmailAddress(recipient)) {
      return skip('NO_RECIPIENT');
    }
    return { row, recipient };
  }

  private tryRender(
    ids: { tenantId: string; requestId: string },
    render: () => EmailDraft | null,
  ): EmailDraft | null {
    try {
      const draft = render();
      if (!draft) {
        this.logger.warn(
          `Online booking email not written: tenant ${ids.tenantId}, request ${ids.requestId}: appointment time missing`,
        );
      }
      return draft;
    } catch (error) {
      this.logger.warn(
        `Online booking email not written: tenant ${ids.tenantId}, request ${ids.requestId}: ${error instanceof Error ? error.message : 'render failed'}`,
      );
      return null;
    }
  }
}
