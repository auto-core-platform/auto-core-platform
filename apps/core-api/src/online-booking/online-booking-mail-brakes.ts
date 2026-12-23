import { Injectable, Logger } from '@nestjs/common';
import * as Sentry from '@sentry/node';
import { createHmac } from 'node:crypto';
import { PublicRateLimitStore } from '../landing-demo-access/public-rate-limit.store.js';
import { SystemPrismaService } from '../prisma/system-prisma.service.js';
import { normalizeEmail } from './online-booking-normalize.js';
import { deriveOnlineBookingKey } from './online-booking-secrets.js';
import {
  OTP_MAILS_PER_RECIPIENT_PER_DAY,
  OTP_MAILS_PER_RECIPIENT_PER_HOUR,
  PENDING_REQUESTS_WARNING_THRESHOLD,
} from './online-booking.constants.js';

const HOUR_MS = 3_600_000;
const HOUR_SCOPE = 'online-booking-otp:hour';
const DAY_SCOPE = 'online-booking-otp:day';

/**
 * The two brakes of the public submit path (ADR-0041 §4.1). The recipient counters are platform-wide and hold
 * only an HMAC of the address: no address and no tenant.
 */
@Injectable()
export class OnlineBookingMailBrakes {
  private readonly logger = new Logger(OnlineBookingMailBrakes.name);

  constructor(
    private readonly counters: PublicRateLimitStore,
    private readonly systemPrisma: SystemPrismaService,
  ) {}

  /** Books one code mail for the address. False: the hourly or daily cap is used up, so send nothing. */
  async takeRecipientMail(email: string, now: Date): Promise<boolean> {
    const key = createHmac('sha256', deriveOnlineBookingKey('recipient'))
      .update(normalizeEmail(email))
      .digest('hex');
    const hour = await this.counters.consume(
      { scope: HOUR_SCOPE, key },
      { max: OTP_MAILS_PER_RECIPIENT_PER_HOUR, ttlMs: HOUR_MS },
      now,
    );
    if (!hour.allowed) {
      return false;
    }
    const day = await this.counters.consume(
      { scope: DAY_SCOPE, key },
      { max: OTP_MAILS_PER_RECIPIENT_PER_DAY, ttlMs: 24 * HOUR_MS },
      now,
    );
    return day.allowed;
  }

  /** Counters live at most 24 hours. */
  async purgeExpiredCounters(now: Date): Promise<void> {
    await this.systemPrisma.publicRateLimitCounter.deleteMany({
      where: {
        scope: { in: [HOUR_SCOPE, DAY_SCOPE] },
        expires_at: { lte: now },
      },
    });
  }

  warnOnPendingRequests(
    site: { tenantId: string; siteId: string },
    pending: number,
  ): void {
    if (pending < PENDING_REQUESTS_WARNING_THRESHOLD) {
      return;
    }
    const message = 'online booking: many unverified requests at one site';
    this.logger.warn(`${message} (${pending}, site ${site.siteId})`);
    Sentry.captureMessage(message, {
      level: 'warning',
      tags: { tenant_id: site.tenantId, site_id: site.siteId },
      fingerprint: ['online-booking-pending', site.siteId],
    });
  }
}
