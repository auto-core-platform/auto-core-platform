import {
  BadRequestException,
  ConflictException,
  GoneException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  Prisma,
  WorkshopBookingRequestStatus,
  type BayKind,
  type WorkshopBookingRequest,
} from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { DashboardRealtimeService } from '../dashboard-realtime/dashboard-realtime.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { lockSitesAndAssertActive } from '../site/document-retarget.helpers.js';
import { findOccupyingHolds } from '../workshop/workshop-booking-holds.js';
import {
  plannerBayFilter,
  plannerOrderFilter,
} from '../workshop/workshop-planner.queries.js';
import type { PlannerBookableOrder } from '../workshop/workshop-planner.bookings.js';
import { loadMechanicFreeMinutes } from '../workshop/workshop-planner.mechanic-hours.js';
import { appointmentEnd } from '../workshop/workshop-planner.slot-data.js';
import { findWorkshopSlots } from '../workshop/workshop-planner.slots.js';
import { WorkshopScheduleService } from '../workshop/workshop-schedule.service.js';
import { WorkshopSettingsService } from '../workshop/workshop-settings.service.js';
import {
  BookingHoldResponseDto,
  SubmitBookingRequestDto,
  SubmitBookingRequestResponseDto,
  VerifyBookingRequestDto,
} from './dto/online-booking-public.dto.js';
import {
  checkAltchaSolution,
  createAltchaChallenge,
  parseAltchaPayload,
  type AltchaChallenge,
} from './online-booking-altcha.js';
import { holdExpiry } from './online-booking-hold-expiry.js';
import {
  assertWithinOnlineLimits,
  isInsideBookingWindow,
  type PublicBookingSite,
} from './online-booking-limits.js';
import { OnlineBookingMailBrakes } from './online-booking-mail-brakes.js';
import { OnlineBookingNotificationService } from './online-booking-notification.service.js';
import {
  hashVerifyPayload,
  normalizeEmail,
  bookingPlateKey,
} from './online-booking-normalize.js';
import {
  OnlineBookingOtpDelivery,
  generateOtpCode,
  hashOtpCode,
  otpMatches,
} from './online-booking-otp.js';
import { PublicOnlineBookingLookup } from './public-online-booking.lookup.js';
import {
  IDEMPOTENCY_KEY_PATTERN,
  MAX_PENDING_REQUESTS_PER_SITE,
  ONLINE_BOOKING_CAPTCHA_INVALID_CODE,
  ONLINE_BOOKING_NOT_FOUND,
  PUBLIC_SLUG_PATTERN,
  ONLINE_BOOKING_IDEMPOTENCY_CONFLICT_CODE,
  ONLINE_BOOKING_OTP_EXPIRED_CODE,
  ONLINE_BOOKING_OTP_INVALID_CODE,
  ONLINE_BOOKING_OTP_RESEND_LIMIT_CODE,
  ONLINE_BOOKING_OTP_RESEND_THROTTLED_CODE,
  ONLINE_BOOKING_REQUEST_GONE_CODE,
  ONLINE_BOOKING_REQUEST_REALTIME_TYPE,
  ONLINE_BOOKING_SLOT_TAKEN_CODE,
  OTP_MAX_ATTEMPTS,
  OTP_MAX_RESENDS,
  OTP_RESEND_MIN_INTERVAL_MS,
  OTP_VALIDITY_MS,
  PENDING_REQUEST_TTL_MS,
} from './online-booking.constants.js';

function isUniqueViolation(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2002'
  );
}

function slotTakenError(): ConflictException {
  return new ConflictException({
    code: ONLINE_BOOKING_SLOT_TAKEN_CODE,
    message: 'The slot is no longer free.',
  });
}

function requestGoneError(): GoneException {
  return new GoneException({
    code: ONLINE_BOOKING_REQUEST_GONE_CODE,
    message: 'The request is no longer available.',
  });
}

function holdView(
  row: Pick<
    WorkshopBookingRequest,
    'id' | 'scheduled_start_at' | 'scheduled_end_at' | 'hold_expires_at'
  >,
): BookingHoldResponseDto {
  if (
    !row.scheduled_start_at ||
    !row.scheduled_end_at ||
    !row.hold_expires_at
  ) {
    throw requestGoneError();
  }
  return {
    requestId: row.id,
    status: 'HELD',
    slotStartAt: row.scheduled_start_at.toISOString(),
    slotEndAt: row.scheduled_end_at.toISOString(),
    holdExpiresAt: row.hold_expires_at.toISOString(),
  };
}

/**
 * The public booking path (ADR-0041 §4, §5): submit a request, then verify it with the emailed code and a slot.
 * Only the verify step writes a hold. It runs in one transaction under the site row lock and a bay row lock.
 */
@Injectable()
export class OnlineBookingRequestService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly lookup: PublicOnlineBookingLookup,
    private readonly tenantContext: TenantContextService,
    private readonly settingsService: WorkshopSettingsService,
    private readonly scheduleService: WorkshopScheduleService,
    private readonly otpDelivery: OnlineBookingOtpDelivery,
    private readonly realtime: DashboardRealtimeService,
    private readonly brakes: OnlineBookingMailBrakes,
    private readonly notifications: OnlineBookingNotificationService,
  ) {}

  /** Unknown slug, flag off, inactive tenant or site: one and the same 404. */
  async resolveSite(slug: string): Promise<PublicBookingSite> {
    const found = PUBLIC_SLUG_PATTERN.test(slug)
      ? await this.lookup.findBySlug(slug)
      : null;
    if (!found?.onlineBookingEnabled) {
      throw new NotFoundException(ONLINE_BOOKING_NOT_FOUND);
    }
    this.tenantContext.setPublicOnlineBookingTenant(found.tenantId);
    return { tenantId: found.tenantId, siteId: found.siteId, ...found.limits };
  }

  async createChallenge(
    slug: string,
    now = new Date(),
  ): Promise<AltchaChallenge> {
    const site = await this.resolveSite(slug);
    return createAltchaChallenge(site.tenantId, now);
  }

  async submit(
    slug: string,
    dto: SubmitBookingRequestDto,
    now = new Date(),
  ): Promise<SubmitBookingRequestResponseDto> {
    const site = await this.resolveSite(slug);
    await this.consumeAltcha(site, dto.altcha, now);
    const type = await this.prisma.workshopAppointmentType.findFirst({
      where: {
        id: dto.appointmentTypeId,
        tenant_id: site.tenantId,
        is_active: true,
        is_online_bookable: true,
      },
      select: { id: true },
    });
    if (!type) {
      throw new NotFoundException(ONLINE_BOOKING_NOT_FOUND);
    }
    const requestId = randomUUID();
    const code = generateOtpCode();
    const stored = await this.storePending(
      site,
      {
        id: requestId,
        tenant_id: site.tenantId,
        site_id: site.siteId,
        appointment_type_id: type.id,
        customer_name: dto.customerName.trim(),
        email: dto.email.trim(),
        email_normalized: normalizeEmail(dto.email),
        plate: dto.plate.trim(),
        plate_normalized: bookingPlateKey(dto.plate),
        phone: dto.phone?.trim() || null,
        vehicle_label: dto.vehicleLabel?.trim() || null,
        message: dto.message?.trim() || null,
        locale: dto.locale ?? 'de',
        otp_hash: hashOtpCode(requestId, code),
        otp_issued_at: now,
        pending_expires_at: new Date(now.getTime() + PENDING_REQUEST_TTL_MS),
      },
      now,
    );
    // Over the site's bound nothing is stored or sent; the answer stays the same (ADR-0041 §4.1).
    if (!stored) {
      return { requestId };
    }
    if (!(await this.brakes.takeRecipientMail(dto.email, now))) {
      await this.prisma.workshopBookingRequest.updateMany({
        where: {
          id: requestId,
          tenant_id: site.tenantId,
          site_id: site.siteId,
        },
        data: { otp_suppressed: true },
      });
      return { requestId };
    }
    await this.otpDelivery.deliver({
      tenantId: site.tenantId,
      siteId: site.siteId,
      requestId,
      email: dto.email.trim(),
      code,
      locale: dto.locale ?? 'de',
    });
    return { requestId };
  }

  /**
   * Stores the request unless the site already holds the most unverified requests. The site row lock keeps
   * parallel submits from passing the bound together. False means nothing was stored.
   */
  private async storePending(
    site: PublicBookingSite,
    data: Prisma.WorkshopBookingRequestUncheckedCreateInput,
    now: Date,
  ): Promise<boolean> {
    const pending = await this.prisma.$transaction(async (tx) => {
      await lockSitesAndAssertActive(tx, site.tenantId, [site.siteId]);
      const count = await tx.workshopBookingRequest.count({
        where: {
          tenant_id: site.tenantId,
          site_id: site.siteId,
          status: WorkshopBookingRequestStatus.PENDING_VERIFICATION,
          pending_expires_at: { gt: now },
        },
      });
      if (count >= MAX_PENDING_REQUESTS_PER_SITE) {
        return null;
      }
      await tx.workshopBookingRequest.create({ data });
      return count + 1;
    });
    this.brakes.warnOnPendingRequests(
      site,
      pending ?? MAX_PENDING_REQUESTS_PER_SITE,
    );
    return pending !== null;
  }

  /**
   * AUT-2331: a new code for the same unverified request. The old code stops working, the validity restarts and
   * exactly one new outbox row is written. At most once per minute and OTP_MAX_RESENDS times per request; each
   * call counts, whether or not the recipient cap lets a mail out.
   */
  async resendCode(
    slug: string,
    requestId: string,
    now = new Date(),
  ): Promise<void> {
    const site = await this.resolveSite(slug);
    const request = await this.loadPending(site, requestId, now);
    const resends = request.otp_resend_count;
    if (resends >= OTP_MAX_RESENDS) {
      throw new HttpException(
        {
          code: ONLINE_BOOKING_OTP_RESEND_LIMIT_CODE,
          message: 'No more codes can be sent for this request.',
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    const swapped = await this.prisma.workshopBookingRequest.updateMany({
      where: {
        id: requestId,
        tenant_id: site.tenantId,
        site_id: site.siteId,
        status: WorkshopBookingRequestStatus.PENDING_VERIFICATION,
        pending_expires_at: { gt: now },
        otp_issued_at: {
          lte: new Date(now.getTime() - OTP_RESEND_MIN_INTERVAL_MS),
        },
      },
      data: {
        otp_issued_at: now,
        otp_attempts: 0,
        otp_resend_count: resends + 1,
        pending_expires_at: new Date(now.getTime() + PENDING_REQUEST_TTL_MS),
      },
    });
    if (swapped.count === 0) {
      throw new HttpException(
        {
          code: ONLINE_BOOKING_OTP_RESEND_THROTTLED_CODE,
          message: 'Please wait before requesting another code.',
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    // Over the recipient cap the answer is the same, and the code that was last mailed stays valid.
    if (!(await this.brakes.takeRecipientMail(request.email, now))) {
      return;
    }
    const code = generateOtpCode();
    await this.prisma.workshopBookingRequest.updateMany({
      where: {
        id: requestId,
        tenant_id: site.tenantId,
        site_id: site.siteId,
        status: WorkshopBookingRequestStatus.PENDING_VERIFICATION,
      },
      data: { otp_hash: hashOtpCode(requestId, code) },
    });
    await this.otpDelivery.deliver({
      tenantId: site.tenantId,
      siteId: site.siteId,
      requestId,
      email: request.email,
      code,
      locale: request.locale,
      sequence: resends + 1,
    });
  }

  async verify(
    slug: string,
    requestId: string,
    dto: VerifyBookingRequestDto,
    idempotencyKey: string | undefined,
    now = new Date(),
  ): Promise<BookingHoldResponseDto> {
    if (!idempotencyKey || !IDEMPOTENCY_KEY_PATTERN.test(idempotencyKey)) {
      throw new BadRequestException('Idempotency-Key header is required.');
    }
    const site = await this.resolveSite(slug);
    const hash = hashVerifyPayload({
      requestId,
      code: dto.code,
      slotStartAt: dto.slotStartAt,
    });
    const replay = await this.findIdempotent(this.prisma, site, idempotencyKey);
    if (replay) {
      return this.replayHold(replay, hash);
    }

    await this.consumeAttempt(site, requestId, now);
    const request = await this.loadPending(site, requestId, now);
    this.assertOtp(request, dto.code, now);

    try {
      const { hold, mail } = await this.prisma.$transaction(async (tx) => {
        const held = await this.hold(
          tx,
          site,
          request,
          dto,
          idempotencyKey,
          hash,
          now,
        );
        // One row per request: a raced replay finds the mail already written (AUT-3803).
        const received = await this.notifications.enqueueReceivedInTx(tx, {
          tenantId: site.tenantId,
          siteId: site.siteId,
          requestId: request.id,
        });
        return { hold: held, mail: received };
      });
      await this.notifications.wakeUp(mail, site.tenantId);
      this.realtime.emitEntityUpdated(site.tenantId, {
        type: ONLINE_BOOKING_REQUEST_REALTIME_TYPE,
        action: 'CREATED',
        entityId: request.id,
        siteId: site.siteId,
        status: 'HELD',
      });
      return hold;
    } catch (error) {
      if (isUniqueViolation(error)) {
        const raced = await this.findIdempotent(
          this.prisma,
          site,
          idempotencyKey,
        );
        if (raced) {
          return this.replayHold(raced, hash);
        }
      }
      throw error;
    }
  }

  private async consumeAltcha(
    site: PublicBookingSite,
    payload: string,
    now: Date,
  ): Promise<void> {
    const solution = parseAltchaPayload(payload);
    const check = solution
      ? checkAltchaSolution(site.tenantId, solution, now)
      : null;
    if (!check?.ok) {
      throw this.captchaInvalid();
    }
    try {
      await this.prisma.workshopAltchaChallenge.create({
        data: {
          tenant_id: site.tenantId,
          challenge_hash: check.challengeHash,
          expires_at: check.expiresAt,
        },
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw this.captchaInvalid();
      }
      throw error;
    }
    await this.prisma.workshopAltchaChallenge.deleteMany({
      where: { tenant_id: site.tenantId, expires_at: { lt: now } },
    });
  }

  private captchaInvalid(): BadRequestException {
    return new BadRequestException({
      code: ONLINE_BOOKING_CAPTCHA_INVALID_CODE,
      message: 'The security check failed.',
    });
  }

  private findIdempotent(
    db: Pick<Prisma.TransactionClient, 'workshopBookingRequestIdempotency'>,
    site: PublicBookingSite,
    key: string,
  ) {
    return db.workshopBookingRequestIdempotency.findFirst({
      where: { tenant_id: site.tenantId, site_id: site.siteId, key },
      select: {
        request_hash: true,
        booking_request: {
          select: {
            id: true,
            scheduled_start_at: true,
            scheduled_end_at: true,
            hold_expires_at: true,
          },
        },
      },
    });
  }

  private replayHold(
    stored: NonNullable<Awaited<ReturnType<typeof this.findIdempotent>>>,
    hash: string,
  ): BookingHoldResponseDto {
    if (stored.request_hash !== hash) {
      throw new ConflictException({
        code: ONLINE_BOOKING_IDEMPOTENCY_CONFLICT_CODE,
        message: 'The key was already used with different details.',
      });
    }
    return holdView(stored.booking_request);
  }

  /**
   * ADR-0041 §4.3.1: every verify call consumes one attempt in its own committed statement, so a rolled-back
   * booking never refunds it. With nothing consumed the request is held, expired or gone.
   */
  private async consumeAttempt(
    site: PublicBookingSite,
    requestId: string,
    now: Date,
  ): Promise<void> {
    const consumed = await this.prisma.workshopBookingRequest.updateMany({
      where: {
        id: requestId,
        tenant_id: site.tenantId,
        site_id: site.siteId,
        status: WorkshopBookingRequestStatus.PENDING_VERIFICATION,
        otp_attempts: { lt: OTP_MAX_ATTEMPTS },
        pending_expires_at: { gt: now },
      },
      data: { otp_attempts: { increment: 1 } },
    });
    if (consumed.count > 0) {
      return;
    }
    await this.prisma.workshopBookingRequest.updateMany({
      where: {
        id: requestId,
        tenant_id: site.tenantId,
        site_id: site.siteId,
        status: WorkshopBookingRequestStatus.PENDING_VERIFICATION,
      },
      data: { status: WorkshopBookingRequestStatus.EXPIRED, otp_hash: null },
    });
    throw requestGoneError();
  }

  private async loadPending(
    site: PublicBookingSite,
    requestId: string,
    now: Date,
  ): Promise<WorkshopBookingRequest> {
    const request = await this.prisma.workshopBookingRequest.findFirst({
      where: {
        id: requestId,
        tenant_id: site.tenantId,
        site_id: site.siteId,
        status: WorkshopBookingRequestStatus.PENDING_VERIFICATION,
        pending_expires_at: { gt: now },
      },
    });
    if (!request) {
      throw requestGoneError();
    }
    return request;
  }

  private assertOtp(
    request: WorkshopBookingRequest,
    code: string,
    now: Date,
  ): void {
    if (
      !request.otp_hash ||
      !request.otp_issued_at ||
      now.getTime() - request.otp_issued_at.getTime() > OTP_VALIDITY_MS
    ) {
      throw new GoneException({
        code: ONLINE_BOOKING_OTP_EXPIRED_CODE,
        message: 'The code has expired.',
      });
    }
    if (!otpMatches(request.id, code, request.otp_hash)) {
      throw new BadRequestException({
        code: ONLINE_BOOKING_OTP_INVALID_CODE,
        message: 'The code is not correct.',
      });
    }
  }

  /** ADR-0041 §5: site lock, slot validity, limits, bay lock, then the hold. */
  private async hold(
    tx: Prisma.TransactionClient,
    site: PublicBookingSite,
    request: WorkshopBookingRequest,
    dto: VerifyBookingRequestDto,
    idempotencyKey: string,
    hash: string,
    now: Date,
  ): Promise<BookingHoldResponseDto> {
    await lockSitesAndAssertActive(tx, site.tenantId, [site.siteId]);
    const raced = await this.findIdempotent(tx, site, idempotencyKey);
    if (raced) {
      return this.replayHold(raced, hash);
    }
    const current = await tx.workshopBookingRequest.findFirst({
      where: {
        id: request.id,
        tenant_id: site.tenantId,
        site_id: site.siteId,
        status: WorkshopBookingRequestStatus.PENDING_VERIFICATION,
      },
      select: { id: true },
    });
    if (!current) {
      throw requestGoneError();
    }

    const slot = await this.pickBay(tx, site, request, dto.slotStartAt, now);
    const holdExpiresAt = holdExpiry({
      ...slot.calendar,
      now,
      ttlHours: site.holdTtlHours,
      slotStart: slot.start,
    });
    const held = await tx.workshopBookingRequest.updateMany({
      where: {
        id: request.id,
        tenant_id: site.tenantId,
        site_id: site.siteId,
        status: WorkshopBookingRequestStatus.PENDING_VERIFICATION,
      },
      data: {
        status: WorkshopBookingRequestStatus.HELD,
        otp_hash: null,
        verified_at: now,
        bay_id: slot.bayId,
        scheduled_start_at: slot.start,
        scheduled_end_at: slot.end,
        hold_expires_at: holdExpiresAt,
      },
    });
    if (held.count === 0) {
      throw requestGoneError();
    }
    await tx.workshopBookingRequestIdempotency.create({
      data: {
        tenant_id: site.tenantId,
        site_id: site.siteId,
        key: idempotencyKey,
        request_hash: hash,
        booking_request_id: request.id,
      },
    });
    return holdView({
      id: request.id,
      scheduled_start_at: slot.start,
      scheduled_end_at: slot.end,
      hold_expires_at: holdExpiresAt,
    });
  }

  private async pickBay(
    tx: Prisma.TransactionClient,
    site: PublicBookingSite,
    request: WorkshopBookingRequest,
    slotStartAt: string,
    now: Date,
  ) {
    const { tenantId, siteId } = site;
    const start = new Date(slotStartAt);
    const type = await tx.workshopAppointmentType.findFirst({
      where: {
        id: request.appointment_type_id,
        tenant_id: tenantId,
        is_active: true,
        is_online_bookable: true,
      },
      select: { default_duration_minutes: true, required_bay_kind: true },
    });
    if (!type) {
      throw new NotFoundException(ONLINE_BOOKING_NOT_FOUND);
    }
    const settings = await this.settingsService.getSettingsForSite(
      tenantId,
      siteId,
    );
    const durationMinutes =
      Math.ceil(type.default_duration_minutes / settings.slot_minutes) *
      settings.slot_minutes;
    if (!isInsideBookingWindow(start, now, site)) {
      throw slotTakenError();
    }
    const holidays = await tx.workshopHoliday.findMany({
      where: { tenant_id: tenantId, site_id: siteId },
    });
    const calendar = {
      timeZone: settings.timezone,
      holidays,
      openingHours: settings.openingHours,
    };
    const end = appointmentEnd(start, durationMinutes, calendar);
    if (!end) {
      throw slotTakenError();
    }

    const range = { from: start, to: end };
    const [allBays, orders, holds] = await Promise.all([
      tx.bay.findMany({
        where: { tenant_id: tenantId, site_id: siteId, ...plannerBayFilter() },
        orderBy: [{ sort_order: 'asc' }, { name: 'asc' }],
        select: { id: true, sort_order: true, kind: true },
      }),
      tx.workshopOrder.findMany({
        where: {
          tenant_id: tenantId,
          site_id: siteId,
          ...plannerOrderFilter(range, undefined, now),
        },
        select: {
          id: true,
          order_number: true,
          status: true,
          bay_id: true,
          mechanic_id: true,
          scheduled_start_at: true,
          scheduled_end_at: true,
          car_with_customer_since: true,
          vehicle: {
            select: { id: true, make: true, model: true, year: true },
          },
        },
      }),
      findOccupyingHolds(tx, {
        tenantId,
        siteId,
        now,
        overlapping: { from: start, to: end },
      }),
    ]);
    // The planner's mechanic rule also applies online (AUT-3825).
    const mechanicFreeMinutes = await loadMechanicFreeMinutes(tx, {
      tenantId,
      siteId,
      timeZone: settings.timezone,
      openingHours: settings.openingHours,
      holidays,
      range,
      now,
    });
    // Only bays of the kind the appointment type requires take part (AUT-2153).
    const bays = baysOfKind(allBays, type.required_bay_kind);
    const candidates = findWorkshopSlots({
      timeZone: settings.timezone,
      slotMinutes: settings.slot_minutes,
      range,
      durationMinutes,
      bays,
      holidays,
      openingHours: settings.openingHours,
      orders: orders as PlannerBookableOrder[],
      holds,
      mechanicFreeMinutes,
      now,
    }).filter((slot) => slot.startAt.getTime() === start.getTime());
    if (candidates.length === 0) {
      throw slotTakenError();
    }

    await assertWithinOnlineLimits({
      tx,
      site,
      now,
      slotStart: start,
      durationMinutes,
      timeZone: settings.timezone,
      holidays,
      openingHours: settings.openingHours,
      activeBayCount: allBays.length,
      emailNormalized: request.email_normalized,
      plateNormalized: request.plate_normalized,
    });

    for (const candidate of candidates) {
      try {
        await this.scheduleService.assertBayHoldable(
          { tenantId, siteId, bayId: candidate.bayId, start, end },
          tx,
        );
        return { bayId: candidate.bayId, start, end, calendar };
      } catch (error) {
        if (
          !(error instanceof ConflictException) &&
          !(error instanceof NotFoundException)
        ) {
          throw error;
        }
      }
    }
    throw slotTakenError();
  }
}

/** Bays of the required kind; no requirement keeps every bay (AUT-2153). */
function baysOfKind<T extends { kind: BayKind }>(
  bays: T[],
  kind: BayKind | null,
): T[] {
  return kind ? bays.filter((bay) => bay.kind === kind) : bays;
}
