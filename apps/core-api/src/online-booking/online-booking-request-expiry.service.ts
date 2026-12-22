import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import {
  WorkshopBookingRequestReason,
  WorkshopBookingRequestStatus,
} from '@prisma/client';
import { RequestContextService } from '../common/services/request-context.service.js';
import { DashboardRealtimeService } from '../dashboard-realtime/dashboard-realtime.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SystemPrismaService } from '../prisma/system-prisma.service.js';
import {
  OnlineBookingNotificationService,
  type OnlineBookingEmailResult,
} from './online-booking-notification.service.js';
import { OnlineBookingMailBrakes } from './online-booking-mail-brakes.js';
import {
  ONLINE_BOOKING_REQUEST_EXPIRY_BATCH,
  ONLINE_BOOKING_REQUEST_EXPIRY_JOB,
  ONLINE_BOOKING_REQUEST_REALTIME_TYPE,
} from './online-booking.constants.js';

export type BookingExpiryResult = {
  holdsExpired: number;
  pendingExpired: number;
};

/**
 * Expiry of booking requests (ADR-0041 §4.6). The job takes the cron advisory lock, so two runners never work at
 * once. Each hold is also released by a guarded `HELD → EXPIRED` update, so an overlapping run that got past the
 * lock still releases it once. An `ACCEPTED` or `REJECTED` request never matches the guard.
 */
@Injectable()
export class OnlineBookingRequestExpiryService {
  private readonly logger = new Logger(OnlineBookingRequestExpiryService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly systemPrisma: SystemPrismaService,
    private readonly requestContext: RequestContextService,
    private readonly notifications: OnlineBookingNotificationService,
    private readonly realtime: DashboardRealtimeService,
    private readonly brakes: OnlineBookingMailBrakes,
  ) {}

  @Cron('*/5 * * * *', { name: ONLINE_BOOKING_REQUEST_EXPIRY_JOB })
  async expireRequests(): Promise<void> {
    await this.run();
  }

  async run(): Promise<boolean> {
    return this.systemPrisma.withCronJobLock(
      ONLINE_BOOKING_REQUEST_EXPIRY_JOB,
      async () => {
        const tenants = await this.systemPrisma.tenant.findMany({
          select: { id: true },
        });
        const now = new Date();
        await this.brakes.purgeExpiredCounters(now);
        for (const tenant of tenants) {
          try {
            await this.requestContext.runAsWorker(
              tenant.id,
              () => this.expireForTenant(tenant.id, now),
              { workerId: ONLINE_BOOKING_REQUEST_EXPIRY_JOB },
            );
          } catch (cause) {
            this.logger.error(
              `Booking request expiry failed: ${cause instanceof Error ? cause.name : 'unknown'}`,
            );
          }
        }
      },
      this.logger,
    );
  }

  async expireForTenant(
    tenantId: string,
    now: Date,
  ): Promise<BookingExpiryResult> {
    const pending = await this.prisma.workshopBookingRequest.updateMany({
      where: {
        tenant_id: tenantId,
        status: WorkshopBookingRequestStatus.PENDING_VERIFICATION,
        pending_expires_at: { lte: now },
      },
      data: { status: WorkshopBookingRequestStatus.EXPIRED, otp_hash: null },
    });
    const due = await this.prisma.workshopBookingRequest.findMany({
      where: {
        tenant_id: tenantId,
        status: WorkshopBookingRequestStatus.HELD,
        hold_expires_at: { lte: now },
      },
      select: { id: true, site_id: true },
      orderBy: { hold_expires_at: 'asc' },
      take: ONLINE_BOOKING_REQUEST_EXPIRY_BATCH,
    });
    let holdsExpired = 0;
    for (const row of due) {
      if (await this.expireHold(tenantId, row, now)) {
        holdsExpired += 1;
      }
    }
    return { holdsExpired, pendingExpired: pending.count };
  }

  private async expireHold(
    tenantId: string,
    row: { id: string; site_id: string },
    now: Date,
  ): Promise<boolean> {
    const mail = await this.prisma.$transaction(
      async (tx): Promise<OnlineBookingEmailResult | null> => {
        const guard = await tx.workshopBookingRequest.updateMany({
          where: {
            id: row.id,
            tenant_id: tenantId,
            site_id: row.site_id,
            status: WorkshopBookingRequestStatus.HELD,
            hold_expires_at: { lte: now },
          },
          data: {
            status: WorkshopBookingRequestStatus.EXPIRED,
            reason: WorkshopBookingRequestReason.EXPIRED,
            decided_at: now,
          },
        });
        if (guard.count === 0) {
          return null;
        }
        return this.notifications.enqueueRejectedInTx(tx, {
          tenantId,
          siteId: row.site_id,
          requestId: row.id,
          reason: WorkshopBookingRequestReason.EXPIRED,
        });
      },
    );
    const expired = mail !== null;
    if (mail) {
      await this.notifications.wakeUp(mail, tenantId);
    }
    if (expired) {
      this.realtime.emitEntityUpdated(tenantId, {
        type: ONLINE_BOOKING_REQUEST_REALTIME_TYPE,
        action: 'UPDATED',
        entityId: row.id,
        siteId: row.site_id,
        status: 'EXPIRED',
      });
    }
    return expired;
  }
}
