import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import {
  AuditLogAction,
  NotificationOutboxStatus,
  Prisma,
  WorkshopBookingRequestStatus,
} from '@prisma/client';
import { AuditService } from '../audit/audit.service.js';
import { RequestContextService } from '../common/services/request-context.service.js';
import { SiteContextService } from '../common/services/site-context.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { ERASED_BOOKING_EMAIL } from '../custom-fields/customer-erasure-residue.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SystemPrismaService } from '../prisma/system-prisma.service.js';
import { runForEachTenant } from '../scheduler/run-for-each-tenant.js';
import {
  ONLINE_BOOKING_REQUEST_NOT_FOUND_CODE,
  ONLINE_BOOKING_RETENTION,
  ONLINE_BOOKING_RETENTION_BATCH,
  ONLINE_BOOKING_RETENTION_JOB,
} from './online-booking.constants.js';

export type BookingRetentionCounts = {
  toDelete: number;
  toAnonymize: number;
};

const DAY_MS = 24 * 60 * 60 * 1000;
const ORDER_MESSAGE_PREFIX = 'Online-Buchungsanfrage: ';

/** Never confirmed: no `verified_at`, and the 15 minutes to confirm ran out long enough ago. */
function unverifiedDueWhere(
  tenantId: string,
  now: Date,
): Prisma.WorkshopBookingRequestWhereInput {
  const cutoff = new Date(
    now.getTime() - ONLINE_BOOKING_RETENTION.unverifiedDays * DAY_MS,
  );
  return {
    tenant_id: tenantId,
    retention_hold: false,
    verified_at: null,
    status: {
      in: [
        WorkshopBookingRequestStatus.PENDING_VERIFICATION,
        WorkshopBookingRequestStatus.EXPIRED,
      ],
    },
    pending_expires_at: { lte: cutoff },
  };
}

/** Confirmed and closed long enough ago. Rows from before `decided_at` existed count from their last change. */
function decidedDueWhere(
  tenantId: string,
  now: Date,
): Prisma.WorkshopBookingRequestWhereInput {
  const cutoff = new Date(
    now.getTime() - ONLINE_BOOKING_RETENTION.decidedDays * DAY_MS,
  );
  return {
    tenant_id: tenantId,
    retention_hold: false,
    anonymized_at: null,
    verified_at: { not: null },
    status: {
      in: [
        WorkshopBookingRequestStatus.ACCEPTED,
        WorkshopBookingRequestStatus.REJECTED,
        WorkshopBookingRequestStatus.EXPIRED,
      ],
    },
    OR: [
      { decided_at: { lte: cutoff } },
      { decided_at: null, updatedAt: { lte: cutoff } },
    ],
  };
}

/**
 * Daily retention of online booking requests (ADR-0041 §9.3): never confirmed requests are deleted, decided ones
 * anonymised, and their mail rows cleared in the same transaction. A tenant with data from before this job only gets
 * the counts until someone approves the deletion, because deleted data does not come back.
 */
@Injectable()
export class OnlineBookingRetentionService {
  private readonly logger = new Logger(OnlineBookingRetentionService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly systemPrisma: SystemPrismaService,
    private readonly requestContext: RequestContextService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
    private readonly audit: AuditService,
  ) {}

  @Cron('13 4 * * *', { name: ONLINE_BOOKING_RETENTION_JOB })
  async retainRequests(): Promise<void> {
    await this.run();
  }

  async run(): Promise<boolean> {
    return this.systemPrisma.withCronJobLock(
      ONLINE_BOOKING_RETENTION_JOB,
      () =>
        runForEachTenant(
          {
            systemPrisma: this.systemPrisma,
            requestContext: this.requestContext,
            logger: this.logger,
          },
          ONLINE_BOOKING_RETENTION_JOB,
          async (tenantId, now) => {
            await this.retainForTenant(tenantId, now);
          },
        ),
      this.logger,
    );
  }

  /** Returns what was removed; without approval what would be removed, and nothing is written. */
  async retainForTenant(
    tenantId: string,
    now: Date,
  ): Promise<BookingRetentionCounts> {
    if (!(await this.approvedAt(tenantId))) {
      const due = await this.countDue(tenantId, now);
      if (due.toDelete + due.toAnonymize > 0) {
        this.logger.log(
          `Booking retention dry run, tenant ${tenantId}: ${due.toDelete} to delete, ${due.toAnonymize} to anonymise`,
        );
      }
      return due;
    }
    const done = {
      toDelete: await this.forEachDue(unverifiedDueWhere(tenantId, now), (id) =>
        this.deleteUnverified(tenantId, id, now),
      ),
      toAnonymize: await this.forEachDue(decidedDueWhere(tenantId, now), (id) =>
        this.anonymize(tenantId, id, now),
      ),
    };
    if (done.toDelete + done.toAnonymize > 0) {
      this.logger.log(
        `Booking retention, tenant ${tenantId}: ${done.toDelete} deleted, ${done.toAnonymize} anonymised`,
      );
    }
    return done;
  }

  async status(now = new Date()) {
    const tenantId = await this.tenantContext.getTenantId();
    const [approvedAt, due] = await Promise.all([
      this.approvedAt(tenantId),
      this.countDue(tenantId, now),
    ]);
    return {
      approvedAt: approvedAt?.toISOString() ?? null,
      ...due,
      ...ONLINE_BOOKING_RETENTION,
    };
  }

  /** Releases the deletion for the whole tenant; the next daily run does it. A second call changes nothing. */
  async approve(now = new Date()) {
    const tenantId = await this.tenantContext.getTenantId();
    await this.prisma.$transaction(async (tx) => {
      const approved = await tx.tenant.updateMany({
        where: { id: tenantId, booking_retention_approved_at: null },
        data: { booking_retention_approved_at: now },
      });
      if (approved.count === 0) return;
      await this.audit.recordTenantMutation(
        {
          entityType: 'Tenant',
          entityId: tenantId,
          action: AuditLogAction.UPDATE,
          before: { booking_retention_approved_at: null },
          after: { booking_retention_approved_at: now.toISOString() },
        },
        tx,
      );
    });
    return this.status(now);
  }

  /** Sets or lifts the Sperrvermerk of one request of the active site. */
  async setHold(requestId: string, hold: boolean) {
    const tenantId = await this.tenantContext.getTenantId();
    const siteId = await this.siteContext.getSiteId();
    await this.prisma.$transaction(async (tx) => {
      const where = {
        id: requestId,
        tenant_id: tenantId,
        site_id: siteId,
        anonymized_at: null,
      };
      const row = await tx.workshopBookingRequest.findFirst({
        where,
        select: { retention_hold: true, updatedAt: true },
      });
      if (!row) {
        throw new NotFoundException({
          code: ONLINE_BOOKING_REQUEST_NOT_FOUND_CODE,
          message: 'The booking request was not found.',
        });
      }
      if (row.retention_hold === hold) return;
      // `updatedAt` orders the history and dates rows without `decided_at`: retention must not move it.
      await tx.workshopBookingRequest.updateMany({
        where,
        data: { retention_hold: hold, updatedAt: row.updatedAt },
      });
      await this.audit.recordTenantMutation(
        {
          entityType: 'WorkshopBookingRequest',
          entityId: requestId,
          action: AuditLogAction.UPDATE,
          before: { retention_hold: row.retention_hold },
          after: { retention_hold: hold },
        },
        tx,
      );
    });
    return { requestId, retentionHold: hold };
  }

  private async approvedAt(tenantId: string): Promise<Date | null> {
    const tenant = await this.prisma.tenant.findFirst({
      where: { id: tenantId },
      select: { booking_retention_approved_at: true },
    });
    return tenant?.booking_retention_approved_at ?? null;
  }

  private async countDue(
    tenantId: string,
    now: Date,
  ): Promise<BookingRetentionCounts> {
    const [toDelete, toAnonymize] = await Promise.all([
      this.prisma.workshopBookingRequest.count({
        where: unverifiedDueWhere(tenantId, now),
      }),
      this.prisma.workshopBookingRequest.count({
        where: decidedDueWhere(tenantId, now),
      }),
    ]);
    return { toDelete, toAnonymize };
  }

  /** Walks the due rows by id, so a row that stays behind is not read again in the same run. */
  private async forEachDue(
    where: Prisma.WorkshopBookingRequestWhereInput,
    handle: (id: string) => Promise<boolean>,
  ): Promise<number> {
    let handled = 0;
    let after = '';
    for (;;) {
      const rows = await this.prisma.workshopBookingRequest.findMany({
        where: { ...where, id: { gt: after } },
        select: { id: true },
        orderBy: { id: 'asc' },
        take: ONLINE_BOOKING_RETENTION_BATCH,
      });
      for (const { id } of rows) {
        if (await handle(id)) handled += 1;
      }
      if (rows.length < ONLINE_BOOKING_RETENTION_BATCH) return handled;
      after = rows[rows.length - 1].id;
    }
  }

  private async deleteUnverified(
    tenantId: string,
    id: string,
    now: Date,
  ): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      const due = { ...unverifiedDueWhere(tenantId, now), id };
      // Locks the row and re-checks it: a hold set since the read keeps it.
      const locked = await tx.workshopBookingRequest.updateMany({
        where: due,
        data: { otp_hash: null },
      });
      if (locked.count === 0) return false;
      await this.clearMailRows(tx, tenantId, id, now);
      await tx.workshopBookingRequestIdempotency.deleteMany({
        where: { tenant_id: tenantId, booking_request_id: id },
      });
      await tx.workshopBookingRequest.deleteMany({ where: due });
      return true;
    });
  }

  private async anonymize(
    tenantId: string,
    id: string,
    now: Date,
  ): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      const due = { ...decidedDueWhere(tenantId, now), id };
      const row = await tx.workshopBookingRequest.findFirst({
        where: due,
        select: {
          status: true,
          message: true,
          attached_order_id: true,
          updatedAt: true,
        },
      });
      if (!row) return false;
      const changed = await tx.workshopBookingRequest.updateMany({
        where: due,
        data: {
          customer_name: 'Anonymisiert',
          email: ERASED_BOOKING_EMAIL,
          email_normalized: ERASED_BOOKING_EMAIL,
          plate: '',
          plate_normalized: '',
          phone: null,
          message: null,
          vehicle_label: null,
          otp_hash: null,
          anonymized_at: now,
          // Keeps the row at its place in the history instead of above today's decisions.
          updatedAt: row.updatedAt,
        },
      });
      if (changed.count === 0) return false;
      if (row.status === WorkshopBookingRequestStatus.ACCEPTED && row.message) {
        await this.keepMessageOnOrder(tx, tenantId, id, {
          message: row.message,
          attachedOrderId: row.attached_order_id,
        });
      }
      await this.clearMailRows(tx, tenantId, id, now);
      return true;
    });
  }

  /**
   * The customer's words stay with the job: they are added to the order notes when neither the reported issue nor the
   * notes still hold them. A deleted order leaves nothing to keep them on.
   */
  private async keepMessageOnOrder(
    tx: Prisma.TransactionClient,
    tenantId: string,
    requestId: string,
    request: { message: string; attachedOrderId: string | null },
  ): Promise<void> {
    // The order may have moved to another site of the tenant since the request was accepted.
    const sites = await tx.site.findMany({
      where: { tenant_id: tenantId },
      select: { id: true },
    });
    const siteIds = sites.map((s) => s.id);
    const order = await tx.workshopOrder.findFirst({
      where: {
        tenant_id: tenantId,
        OR: [{ site_id: { in: siteIds } }, { site_id: null }],
        ...(request.attachedOrderId
          ? { id: request.attachedOrderId }
          : { online_booking_request_id: requestId }),
      },
      select: { id: true, reported_issue: true, notes: true },
    });
    const text = request.message.trim();
    if (!order || `${order.reported_issue}\n${order.notes}`.includes(text)) {
      return;
    }
    const line = `${ORDER_MESSAGE_PREFIX}${text}`;
    await tx.workshopOrder.updateMany({
      where: {
        id: order.id,
        tenant_id: tenantId,
        OR: [{ site_id: { in: siteIds } }, { site_id: null }],
      },
      data: { notes: order.notes ? `${order.notes}\n${line}` : line },
    });
  }

  /** Recipient and content go; status, provider id and timestamps stay (ADR-0041 §9.3). */
  private async clearMailRows(
    tx: Prisma.TransactionClient,
    tenantId: string,
    requestId: string,
    now: Date,
  ): Promise<void> {
    const rows = {
      tenant_id: tenantId,
      source_entity_type: 'WorkshopBookingRequest',
      source_entity_id: requestId,
    };
    // A mail still waiting has no recipient afterwards, so it is not sent.
    await tx.notificationOutbox.updateMany({
      where: { ...rows, status: NotificationOutboxStatus.PENDING },
      data: {
        status: NotificationOutboxStatus.SUPPRESSED,
        suppressed_reason: 'RETENTION',
      },
    });
    await tx.notificationOutbox.updateMany({
      where: rows,
      data: {
        recipient_email: null,
        subject: null,
        body: null,
        calendar_ics: null,
        body_sha256: null,
        payload: Prisma.DbNull,
        last_error_message: null,
        body_purged_at: now,
      },
    });
  }
}
