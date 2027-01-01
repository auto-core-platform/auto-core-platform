import { assertCustomerNamePresent } from '../customer/customer-name.validation.js';
import {
  WORKSHOP_BAY_HELD_BY_ONLINE_REQUEST_CODE,
  WORKSHOP_BAY_HELD_NO_DETAILS_CODE,
  WORKSHOP_BAY_OCCUPIED_CODE,
} from '../workshop/workshop-booking-holds.js';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  Prisma,
  WorkshopBookingRequestReason,
  WorkshopBookingRequestStatus,
  WorkshopOrderPurpose,
  VehicleRecordSource,
  WorkshopOrderStatus,
  type WorkshopBookingRequest,
  AuditLogAction,
} from '@prisma/client';
import { resolveCompanyCountry } from '../customer/customer-company-country.js';
import { AuditService } from '../audit/audit.service.js';
import { isApiKeyPrincipal } from '../auth/types/authenticated-user.js';
import {
  legacyAccessOfRole,
  PermissionResolver,
} from '../permissions/permission-resolver.js';
import { SiteContextService } from '../common/services/site-context.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { assertCustomerNotBlocked } from '../customer/customer-block.helpers.js';
import { checkPayerBlock } from '../workshop/workshop-payer-block.helpers.js';
import { withPhoneDigits } from '../customer/customer-phone.util.js';
import { lockedPreferredPhoneColumns } from '../customer/customer-phones.js';
import { DomainEventStoreService } from '../domain-event-store/domain-event-store.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { lockSitesAndAssertActive } from '../site/document-retarget.helpers.js';
import { normalizePlate } from '../vehicle/vehicle-plate.util.js';
import { UNKNOWN_VEHICLE_YEAR } from '../vehicle/vehicle-incomplete.util.js';
import {
  partyWriteContext,
  setOwnerInTx,
} from '../vehicle/vehicle-party.writer.js';
import { validateCreatePrerequisites } from '../workshop/workshop-intake-create.helpers.js';
import { resolveOrderPayer } from '../invoices/payer/order-payer.js';
import { LIVE_ORDER_STATUSES } from '../workshop/workshop-intake-query.helpers.js';
import { executeCreateOrder } from '../workshop/workshop-intake-insert.helpers.js';
import { effectiveBringAt } from '../workshop/workshop-bring-time.js';
import { generateNextWorkshopOrderNumber } from '../workshop/workshop-intake-number.helpers.js';
import { WorkshopScheduleService } from '../workshop/workshop-schedule.service.js';
import {
  deviatingRequester,
  newRequesterPhone,
  requesterMatchesCustomer,
  unknownRequesterPhone,
  type RequesterCustomer,
} from './online-booking-requester.js';
import { createAppointmentTypeTask } from './online-booking-accept-task.helpers.js';
import {
  AcceptBookingRequestDto,
  BookingRequestDecisionResponseDto,
  BookingRequestHistoryItemDto,
  BookingRequestHistoryQueryDto,
  BookingRequestHistoryResponseDto,
  BookingRequestListResponseDto,
  BookingRequestSummaryResponseDto,
  BookingRequestMatchResponseDto,
  RejectBookingRequestDto,
} from './dto/online-booking-requests.dto.js';
import {
  batchMatchStatuses,
  findCustomerMatch,
  findVehicleByPlate,
  candidateNames,
  toMatchResponse,
  vehicleOwnerName,
} from './online-booking-match.js';
import {
  acceptedPlate,
  newCustomerValues,
  requesterWithCorrectedPhone,
} from './online-booking-new-records.js';
import {
  toOpenOrder,
  type PlateLiveOrder,
} from './online-booking-open-order.js';
import { resolveSiteTimeZone } from '../workshop/workshop-intake-scheduled.helpers.js';
import {
  OnlineBookingNotificationService,
  type OnlineBookingEmailResult,
} from './online-booking-notification.service.js';
import {
  ONLINE_BOOKING_ATTACH_REQUESTER_MISMATCH_CODE,
  ONLINE_BOOKING_CUSTOMER_CANDIDATES_CODE,
  ONLINE_BOOKING_REJECT_NOTE_REQUIRED_CODE,
  ONLINE_BOOKING_REQUEST_NOT_FOUND_CODE,
  ONLINE_BOOKING_REQUEST_NOT_HELD_CODE,
  ONLINE_BOOKING_REQUEST_EXPIRED_CODE,
  ONLINE_BOOKING_REQUEST_ACCEPTED_CODE,
  ONLINE_BOOKING_SLOT_TAKEN_CODE,
  ONLINE_BOOKING_VEHICLE_OWNER_MISMATCH_CODE,
} from './online-booking.constants.js';
import { appointmentWorkMinutes } from '../workshop/workshop-planner.slot-data.js';
import { assertCustomerNotErased } from '../customer/customer-erased.js';

type HeldRequest = WorkshopBookingRequest & {
  bay_id: string;
  scheduled_start_at: Date;
  scheduled_end_at: Date;
};

function notFound(): NotFoundException {
  return new NotFoundException({
    code: ONLINE_BOOKING_REQUEST_NOT_FOUND_CODE,
    message: 'The booking request was not found.',
  });
}

function notHeld(): ConflictException {
  return new ConflictException({
    code: ONLINE_BOOKING_REQUEST_NOT_HELD_CODE,
    message: 'The booking request is no longer open.',
  });
}

/** AUT-1893: names why a request cannot be decided; an accepted one names its order. */
function closedRequest(
  request: {
    status: WorkshopBookingRequestStatus;
    hold_expires_at: Date | null;
    order: { id: string; order_number: string } | null;
  },
  now: Date,
): ConflictException {
  if (
    request.status === WorkshopBookingRequestStatus.ACCEPTED &&
    request.order
  ) {
    return new ConflictException({
      code: ONLINE_BOOKING_REQUEST_ACCEPTED_CODE,
      message: 'The booking request was already accepted.',
      orderId: request.order.id,
      orderNumber: request.order.order_number,
    });
  }
  const lapsed =
    request.status === WorkshopBookingRequestStatus.EXPIRED ||
    (request.status === WorkshopBookingRequestStatus.HELD &&
      request.hold_expires_at !== null &&
      request.hold_expires_at <= now);
  return lapsed
    ? new ConflictException({
        code: ONLINE_BOOKING_REQUEST_EXPIRED_CODE,
        message: 'The booking request has expired.',
      })
    : notHeld();
}

const BAY_HELD_CODES: readonly string[] = [
  WORKSHOP_BAY_HELD_BY_ONLINE_REQUEST_CODE,
  WORKSHOP_BAY_HELD_NO_DETAILS_CODE,
  WORKSHOP_BAY_OCCUPIED_CODE,
];

/** A booking-guard conflict: bay taken by an order or a bay held by an online request. */
function isBayConflict(error: ConflictException): boolean {
  const code = (error.getResponse() as { code?: unknown }).code;
  return typeof code !== 'string' || BAY_HELD_CODES.includes(code);
}

/** AUT-3816: the mail would tell a stranger about the order, so staff must say so on purpose. */
function assertRequesterConfirmed(
  request: HeldRequest,
  customer: Parameters<typeof requesterMatchesCustomer>[1],
  confirmed: boolean | undefined,
): void {
  if (confirmed || requesterMatchesCustomer(request, customer)) return;
  throw new ConflictException({
    code: ONLINE_BOOKING_ATTACH_REQUESTER_MISMATCH_CODE,
    message: "The requester is not the order's customer.",
  });
}

function slotTaken(): ConflictException {
  return new ConflictException({
    code: ONLINE_BOOKING_SLOT_TAKEN_CODE,
    message: 'The slot is no longer free.',
  });
}

function customerCandidates(
  candidates: Array<{
    id: string;
    first_name: string;
    last_name: string;
    company_name?: string | null;
    email: string | null;
    phone: string | null;
    block_level: string;
  }>,
): ConflictException {
  return new ConflictException({
    code: ONLINE_BOOKING_CUSTOMER_CANDIDATES_CODE,
    message: 'Matching customers already exist.',
    candidates: candidates.map((c) => ({
      id: c.id,
      ...candidateNames(c),
      email: c.email,
      phone: c.phone,
      blockLevel: c.block_level,
    })),
  });
}

/** AUT-2330: the conflict names the vehicle and its owner so staff can decide in the dialog. */
function vehicleOwnerMismatch(foreign: {
  id: string;
  plate: string | null;
  make: string;
  model: string;
  customer: {
    first_name: string;
    last_name: string;
    company_name: string | null;
  } | null;
}): ConflictException {
  return new ConflictException({
    code: ONLINE_BOOKING_VEHICLE_OWNER_MISMATCH_CODE,
    message: 'A vehicle with this plate belongs to another customer.',
    vehicleId: foreign.id,
    vehicle: {
      id: foreign.id,
      plate: foreign.plate,
      label: [foreign.make, foreign.model].filter(Boolean).join(' ') || null,
      ownerName: vehicleOwnerName(foreign.customer),
    },
  });
}

const HISTORY_PAGE_SIZE = 20;
const DECIDED_STATUSES = [
  WorkshopBookingRequestStatus.ACCEPTED,
  WorkshopBookingRequestStatus.REJECTED,
  WorkshopBookingRequestStatus.EXPIRED,
];

function parseHistoryCursor(
  raw: string | undefined,
): { updatedAt: Date; id: string } | null {
  const [time, id] = raw?.split('|') ?? [];
  const updatedAt = time ? new Date(time) : null;
  if (!updatedAt || Number.isNaN(updatedAt.getTime()) || !id) return null;
  return { updatedAt, id };
}

type HistoryRow = WorkshopBookingRequest & {
  decided_by: {
    firstName: string | null;
    lastName: string | null;
    email: string;
  } | null;
  appointment_type: { name: string };
  order: { id: string; order_number: string } | null;
  /** AUT-2713: resolved from `attached_order_id` (a plain column, no relation). */
  attached_order: { id: string; order_number: string } | null;
};

/** A hold that ran out before the cron wrote it still reads as expired. */
function historyOutcome(row: HistoryRow): {
  status: BookingRequestHistoryItemDto['status'];
  reason: WorkshopBookingRequestReason | null;
} {
  if (row.status === WorkshopBookingRequestStatus.HELD) {
    return {
      status: WorkshopBookingRequestStatus.EXPIRED,
      reason: WorkshopBookingRequestReason.EXPIRED,
    };
  }
  return {
    status: row.status as BookingRequestHistoryItemDto['status'],
    reason: row.reason,
  };
}

function isoOrNull(date: Date | null): string | null {
  return date?.toISOString() ?? null;
}

/**
 * AUT-3791: an attached request has no appointment of its own, so its one slot is the customer's wish, even if the
 * accept also carried another window.
 */
function historySlots(row: HistoryRow, attached: boolean) {
  if (attached) {
    return {
      slotStartAt: isoOrNull(row.requested_start_at ?? row.scheduled_start_at),
      requestedStartAt: null,
    };
  }
  return {
    slotStartAt: isoOrNull(row.scheduled_start_at),
    requestedStartAt: isoOrNull(row.requested_start_at),
  };
}

function toHistoryItem(row: HistoryRow): BookingRequestHistoryItemDto {
  const attached = row.order === null && row.attached_order !== null;
  return {
    id: row.id,
    customerName: row.customer_name,
    email: row.email,
    plate: row.plate,
    vehicleLabel: row.vehicle_label,
    appointmentTypeName: row.appointment_type.name,
    ...historySlots(row, attached),
    ...historyOutcome(row),
    decidedAt: (
      row.decided_at ??
      row.hold_expires_at ??
      row.updatedAt
    ).toISOString(),
    orderId: (row.order ?? row.attached_order)?.id ?? null,
    orderNumber: (row.order ?? row.attached_order)?.order_number ?? null,
    attached,
    decidedByName: decidedByName(row.decided_by),
    retentionHold: row.retention_hold,
    anonymized: row.anonymized_at !== null,
  };
}

/** AUT-1892: full name, else the email; null when nobody decided (cron expiry, API key, deleted user). */
function decidedByName(user: HistoryRow['decided_by']): string | null {
  if (!user) return null;
  return (
    [user.firstName, user.lastName].filter(Boolean).join(' ').trim() ||
    user.email
  );
}

/** Monday 00:00 UTC of the week of `now`. */
function startOfWeekUtc(now: Date): Date {
  const day = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
  );
  day.setUTCDate(day.getUTCDate() - ((day.getUTCDay() + 6) % 7));
  return day;
}

/** AUT-1887: start and end move together; a half window is a client error, never a silent fallback. */
function assertWindowPair(dto: AcceptBookingRequestDto): void {
  if (Boolean(dto.scheduledStartAt) !== Boolean(dto.scheduledEndAt)) {
    throw new BadRequestException(
      'scheduledStartAt and scheduledEndAt must be sent together.',
    );
  }
}

type WindowOverride = {
  bay_id: string;
  scheduled_start_at: Date;
  scheduled_end_at: Date;
};

/** AUT-1887: the window the advisor chose, or null when the reserved one stays. */
function resolveWindow(
  request: HeldRequest,
  dto: AcceptBookingRequestDto,
): WindowOverride | null {
  if (!dto.bayId && !dto.scheduledStartAt) {
    return null;
  }
  const next = {
    bay_id: dto.bayId ?? request.bay_id,
    scheduled_start_at: dto.scheduledStartAt
      ? new Date(dto.scheduledStartAt)
      : request.scheduled_start_at,
    scheduled_end_at: dto.scheduledEndAt
      ? new Date(dto.scheduledEndAt)
      : request.scheduled_end_at,
  };
  if (next.scheduled_end_at <= next.scheduled_start_at) {
    throw new BadRequestException('The end must be after the start.');
  }
  return next;
}

/** AUT-3791: a moved start remembers what the customer asked for; the same start stays an ordinary confirmation. */
function keepRequestedStart(
  request: HeldRequest,
  next: WindowOverride,
): WindowOverride & { requested_start_at?: Date } {
  const moved =
    next.scheduled_start_at.getTime() !== request.scheduled_start_at.getTime();
  return moved
    ? { ...next, requested_start_at: request.scheduled_start_at }
    : next;
}

function isHeld<T extends WorkshopBookingRequest>(
  row: T,
): row is T & HeldRequest {
  return Boolean(row.bay_id && row.scheduled_start_at && row.scheduled_end_at);
}

/** AUT-3778: "Angefragt von …" for the order note, when name or number differ from the order's customer. */
function requesterNote(
  request: HeldRequest,
  customer: RequesterCustomer,
): string | null {
  const requester = deviatingRequester(request, customer);
  if (!requester) return null;
  const who = [requester.name, requester.phone].filter(Boolean).join(' · ');
  return `Angefragt von ${who}`;
}

/**
 * Staff decisions on verified booking holds (ADR-0041 §4.4, §4.5, §5, §7). Every transition is a guarded
 * `updateMany` on `HELD` with an unexpired hold; a count of 0 is a 409 and nothing else is written.
 */
@Injectable()
export class OnlineBookingDecisionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
    private readonly scheduleService: WorkshopScheduleService,
    private readonly domainEventStore: DomainEventStoreService,
    private readonly notifications: OnlineBookingNotificationService,
    private readonly audit: AuditService,
    private readonly permissionResolver?: PermissionResolver,
  ) {}

  /** Open (undecided, unexpired) requests of the active site and the soonest hold expiry (AUT-1885). */
  async summary(now = new Date()): Promise<BookingRequestSummaryResponseDto> {
    const tenantId = await this.tenantContext.getTenantId();
    const siteId = await this.siteContext.getSiteId();
    const where = {
      tenant_id: tenantId,
      site_id: siteId,
      status: WorkshopBookingRequestStatus.HELD,
      hold_expires_at: { gt: now },
    };
    const [count, soonest] = await Promise.all([
      this.prisma.workshopBookingRequest.count({ where }),
      this.prisma.workshopBookingRequest.findFirst({
        where,
        orderBy: { hold_expires_at: 'asc' },
        select: { hold_expires_at: true },
      }),
    ]);
    return {
      count,
      nextExpiresAt: soonest?.hold_expires_at?.toISOString() ?? null,
    };
  }

  async list(now = new Date()): Promise<BookingRequestListResponseDto> {
    const tenantId = await this.tenantContext.getTenantId();
    const siteId = await this.siteContext.getSiteId();
    const rows = await this.prisma.workshopBookingRequest.findMany({
      where: {
        tenant_id: tenantId,
        site_id: siteId,
        status: WorkshopBookingRequestStatus.HELD,
        hold_expires_at: { gt: now },
      },
      orderBy: [{ scheduled_start_at: 'asc' }, { id: 'asc' }],
      include: {
        appointment_type: { select: { name: true } },
        bay: { select: { name: true } },
      },
    });
    const held = rows.filter(isHeld);
    const statuses = await batchMatchStatuses(this.prisma, tenantId, held);
    const openOrders = await this.findOpenOrders(
      tenantId,
      siteId,
      held.map((row) => row.plate_normalized),
    );
    const calendar = await this.loadCalendar(tenantId, siteId);
    return {
      items: held.map((row, index) => ({
        customerStatus: statuses[index].customerStatus,
        vehicleStatus: statuses[index].vehicleStatus,
        plateHolderName: statuses[index].plateHolderName,
        id: row.id,
        customerName: row.customer_name,
        email: row.email,
        plate: row.plate,
        phone: row.phone,
        vehicleLabel: row.vehicle_label,
        message: row.message,
        appointmentTypeName: row.appointment_type.name,
        bayName: row.bay?.name ?? null,
        slotStartAt: row.scheduled_start_at.toISOString(),
        slotEndAt: row.scheduled_end_at.toISOString(),
        workMinutes: appointmentWorkMinutes(
          { start: row.scheduled_start_at, end: row.scheduled_end_at },
          calendar,
        ),
        holdExpiresAt: (
          row.hold_expires_at ?? row.scheduled_start_at
        ).toISOString(),
        openOrder: toOpenOrder(
          openOrders.get(row.plate_normalized),
          { start: row.scheduled_start_at, end: row.scheduled_end_at },
          calendar.timeZone,
          now,
          row,
        ),
      })),
    };
  }

  /** Time zone, opening hours and holidays of the site, loaded once for the whole list. */
  private async loadCalendar(tenantId: string, siteId: string) {
    const where = { tenant_id: tenantId, site_id: siteId };
    const [timeZone, openingHours, holidays] = await Promise.all([
      resolveSiteTimeZone(this.prisma, tenantId, siteId),
      this.prisma.workshopOpeningHour.findMany({ where }),
      this.prisma.workshopHoliday.findMany({ where }),
    ]);
    return { timeZone, openingHours, holidays };
  }

  /** Live orders per requested plate at this site, earliest first, so staff see them before they decide. */
  private async findOpenOrders(
    tenantId: string,
    siteId: string,
    plates: string[],
  ): Promise<Map<string, PlateLiveOrder[]>> {
    const found = new Map<string, PlateLiveOrder[]>();
    if (plates.length === 0) return found;
    const orders = await this.prisma.workshopOrder.findMany({
      where: {
        tenant_id: tenantId,
        site_id: siteId,
        status: { in: LIVE_ORDER_STATUSES },
        vehicle: { tenant_id: tenantId, plate_normalized: { in: plates } },
      },
      orderBy: [{ scheduled_start_at: 'asc' }, { id: 'asc' }],
      select: {
        id: true,
        order_number: true,
        status: true,
        scheduled_start_at: true,
        scheduled_end_at: true,
        vehicle: { select: { plate_normalized: true } },
        customer: {
          select: {
            first_name: true,
            last_name: true,
            company_name: true,
            email: true,
          },
        },
      },
    });
    for (const order of orders) {
      const plate = order.vehicle.plate_normalized;
      if (!plate) continue;
      found.set(plate, [...(found.get(plate) ?? []), order]);
    }
    return found;
  }

  /**
   * AUT-1891: everything decided or lapsed, newest change first. A `HELD` row whose hold already ran out counts as
   * `EXPIRED` even before the cron wrote it (same rule as the open list). Keyset cursor on `(updatedAt, id)`.
   */
  async history(
    query: BookingRequestHistoryQueryDto,
    now = new Date(),
  ): Promise<BookingRequestHistoryResponseDto> {
    const tenantId = await this.tenantContext.getTenantId();
    const siteId = await this.siteContext.getSiteId();
    const limit = query.limit ?? HISTORY_PAGE_SIZE;
    const and: Prisma.WorkshopBookingRequestWhereInput[] = [
      {
        OR: [
          { status: { in: DECIDED_STATUSES } },
          {
            status: WorkshopBookingRequestStatus.HELD,
            hold_expires_at: { lte: now },
          },
        ],
      },
    ];
    const term = query.q?.trim();
    if (term) {
      const plate = normalizePlate(term);
      and.push({
        OR: [
          { customer_name: { contains: term, mode: 'insensitive' } },
          { email_normalized: { contains: term.toLowerCase() } },
          ...(plate ? [{ plate_normalized: { contains: plate } }] : []),
        ],
      });
    }
    const cursor = parseHistoryCursor(query.cursor);
    if (cursor) {
      and.push({
        OR: [
          { updatedAt: { lt: cursor.updatedAt } },
          { updatedAt: cursor.updatedAt, id: { lt: cursor.id } },
        ],
      });
    }
    const rows = await this.prisma.workshopBookingRequest.findMany({
      where: { tenant_id: tenantId, site_id: siteId, AND: and },
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      include: {
        appointment_type: { select: { name: true } },
        order: { select: { id: true, order_number: true } },
        decided_by: {
          select: { firstName: true, lastName: true, email: true },
        },
      },
    });
    const page = rows.slice(0, limit);
    const last = page[page.length - 1];
    const attachedIds = page.flatMap((row) =>
      row.attached_order_id ? [row.attached_order_id] : [],
    );
    const attachedOrders = attachedIds.length
      ? await this.prisma.workshopOrder.findMany({
          where: {
            id: { in: attachedIds },
            tenant_id: tenantId,
            site_id: siteId,
          },
          select: { id: true, order_number: true },
        })
      : [];
    const expiredThisWeek = await this.prisma.workshopBookingRequest.count({
      where: {
        tenant_id: tenantId,
        site_id: siteId,
        OR: [
          {
            status: WorkshopBookingRequestStatus.EXPIRED,
            decided_at: { gte: startOfWeekUtc(now) },
          },
          {
            status: WorkshopBookingRequestStatus.HELD,
            hold_expires_at: { gte: startOfWeekUtc(now), lte: now },
          },
        ],
      },
    });
    return {
      items: page.map((row) =>
        toHistoryItem({
          ...row,
          attached_order:
            attachedOrders.find(
              (order) => order.id === row.attached_order_id,
            ) ?? null,
        }),
      ),
      nextCursor:
        rows.length > limit && last
          ? `${last.updatedAt.toISOString()}|${last.id}`
          : null,
      expiredThisWeek,
    };
  }

  /**
   * Read-only preview of what `accept` would use (AUT-1881): the customer and vehicle the request matches, the
   * candidates, and whether a new record would be created. Tenant- and site-scoped; only open holds.
   */
  async match(
    requestId: string,
    now = new Date(),
  ): Promise<BookingRequestMatchResponseDto> {
    const tenantId = await this.tenantContext.getTenantId();
    const siteId = await this.siteContext.getSiteId();
    const request = await this.prisma.workshopBookingRequest.findFirst({
      where: {
        id: requestId,
        tenant_id: tenantId,
        site_id: siteId,
        status: WorkshopBookingRequestStatus.HELD,
        hold_expires_at: { gt: now },
      },
    });
    if (!request) {
      throw notFound();
    }
    const { exact, candidates } = await findCustomerMatch(
      this.prisma,
      tenantId,
      request,
    );
    const vehicle = await findVehicleByPlate(
      this.prisma,
      tenantId,
      request.plate_normalized,
      exact?.id ?? null,
    );
    return toMatchResponse(exact, candidates, vehicle);
  }

  /**
   * One transaction: site lock, guarded `HELD → ACCEPTED`, then the normal staff booking path (`assertCanBook`
   * through `executeCreateOrder`), the order link and the notifier hook. The request's own hold no longer
   * occupies the bay once it is `ACCEPTED`, so the booking guard sees only real conflicts.
   */
  async accept(
    requestId: string,
    dto: AcceptBookingRequestDto,
    now = new Date(),
  ): Promise<BookingRequestDecisionResponseDto> {
    assertWindowPair(dto);
    const tenantId = await this.tenantContext.getTenantId();
    const siteId = await this.siteContext.getSiteId();
    const outcome = await this.prisma.$transaction(async (tx) => {
      await lockSitesAndAssertActive(
        tx,
        tenantId,
        [siteId],
        'FOR NO KEY UPDATE',
      );
      const claimed = await this.claim(tx, tenantId, siteId, requestId, now, {
        status: WorkshopBookingRequestStatus.ACCEPTED,
        reason: null,
      });
      const request = await this.applyWindowOverride(
        tx,
        tenantId,
        siteId,
        claimed,
        dto,
      );
      if (dto.attachToOrderId) {
        return this.attachToOrder(
          tx,
          tenantId,
          siteId,
          request,
          dto.attachToOrderId,
          // The customer's own wish, before any window override rewrote the request.
          claimed.scheduled_start_at,
          now,
          dto.confirmOtherRequester,
        );
      }
      const customerId = await this.resolveCustomer(tx, tenantId, request, dto);
      const vehicleId = await this.resolveVehicle(
        tx,
        tenantId,
        request,
        customerId,
        dto,
      );
      const createDto = {
        customerId,
        vehicleId,
        purpose: WorkshopOrderPurpose.CUSTOMER_REPAIR,
        status: WorkshopOrderStatus.SCHEDULED,
        bayId: request.bay_id,
        scheduledStartAt: request.scheduled_start_at.toISOString(),
        scheduledEndAt: request.scheduled_end_at.toISOString(),
        reportedIssue: request.message ?? undefined,
        callbackPhone: undefined as string | undefined,
        allowBringOverLimit: dto.allowBringOverLimit,
        bringAt: dto.bringAt,
      };
      const { customer } = await validateCreatePrerequisites(
        tx,
        tenantId,
        createDto,
        WorkshopOrderPurpose.CUSTOMER_REPAIR,
        // A public booking brings no address.
        false,
      );
      // Same checks as the staff create path: an order-blocked customer is refused (no override on accept),
      // and the customer's default bill-to is carried over.
      if (customer) {
        await assertCustomerNotBlocked({
          customer,
          action: 'ORDERS',
          targetEntityType: 'WorkshopOrder',
          targetEntityId: customer.id,
        });
      }
      createDto.callbackPhone = await this.applyRequesterPhone(
        tx,
        tenantId,
        requesterWithCorrectedPhone(request, dto),
        customer,
        dto.savePhoneToCustomer,
      );
      const payer = await resolveOrderPayer(
        tx,
        tenantId,
        { vehicleId },
        customer,
      );
      // AUT-4624: as for the customer, no exception on accept.
      await checkPayerBlock({
        db: tx,
        tenantId,
        payerId: payer.billToCustomerId,
        customerId,
      });
      const order = await this.createOrder(
        tx,
        tenantId,
        siteId,
        createDto,
        payer.billToCustomerId,
      );
      await tx.workshopOrder.updateMany({
        where: { id: order.id, tenant_id: tenantId, site_id: siteId },
        data: { online_booking_request_id: request.id },
      });
      await createAppointmentTypeTask(
        tx,
        tenantId,
        order.id,
        request.appointment_type_id,
      );
      const mail = await this.notifications.enqueueAcceptedInTx(tx, {
        bringAt: order.bring_at ?? undefined,
        tenantId,
        siteId,
        requestId: request.id,
      });
      return {
        orderId: order.id,
        orderNumber: order.order_number,
        billToSource: payer.source,
        mail,
      };
    });
    await this.notifications.wakeUp(outcome.mail, tenantId);
    return {
      requestId,
      status: 'ACCEPTED',
      orderId: outcome.orderId,
      orderNumber: outcome.orderNumber,
      ...('billToSource' in outcome
        ? { billToSource: outcome.billToSource }
        : {}),
    };
  }

  /**
   * The requested plate already has a live order: the request is closed as accepted without a second order. Its
   * wish goes into the order notes and the mail names the order's appointment and the dropped time. The hold is released with the
   * status change, like any other accept.
   */
  private async attachToOrder(
    tx: Prisma.TransactionClient,
    tenantId: string,
    siteId: string,
    request: HeldRequest,
    orderId: string,
    wishAt: Date,
    now: Date,
    confirmOtherRequester: boolean | undefined,
  ): Promise<{
    orderId: string;
    orderNumber: string;
    mail: OnlineBookingEmailResult;
  }> {
    const order = await tx.workshopOrder.findFirst({
      where: {
        id: orderId,
        tenant_id: tenantId,
        site_id: siteId,
        status: { in: LIVE_ORDER_STATUSES },
        vehicle: {
          tenant_id: tenantId,
          plate_normalized: request.plate_normalized,
        },
      },
      select: {
        id: true,
        order_number: true,
        notes: true,
        scheduled_start_at: true,
        bring_at: true,
        callback_phone: true,
        customer: {
          select: {
            first_name: true,
            last_name: true,
            company_name: true,
            phone: true,
            further_phones: true,
            email: true,
          },
        },
      },
    });
    if (!order) {
      throw new NotFoundException('Workshop order not found');
    }
    assertRequesterConfirmed(request, order.customer, confirmOtherRequester);
    const type = await tx.workshopAppointmentType.findFirst({
      where: { id: request.appointment_type_id, tenant_id: tenantId },
      select: { name: true },
    });
    const wish = [type?.name, request.message]
      .filter((part): part is string => Boolean(part))
      .join(': ');
    const line = [
      `Online-Buchungsanfrage: ${wish || request.plate}`,
      requesterNote(request, order.customer),
    ]
      .filter(Boolean)
      .join(' · ');
    const newPhone = newRequesterPhone(request, order.customer);
    await tx.workshopOrder.updateMany({
      where: { id: order.id, tenant_id: tenantId, site_id: siteId },
      data: {
        notes: order.notes ? `${order.notes}\n${line}` : line,
        // An existing callback number is never overwritten.
        ...(newPhone && !order.callback_phone?.trim()
          ? { callback_phone: newPhone }
          : {}),
      },
    });
    await tx.workshopBookingRequest.updateMany({
      where: { id: request.id, tenant_id: tenantId, site_id: siteId },
      data: { attached_order_id: order.id },
    });
    const mail = await this.notifications.enqueueAcceptedInTx(tx, {
      tenantId,
      siteId,
      requestId: request.id,
      attached: {
        // An appointment that has passed is not announced; the time is then still to be agreed.
        appointmentAt:
          order.scheduled_start_at && order.scheduled_start_at > now
            ? effectiveBringAt({
                bring_at: order.bring_at,
                scheduled_start_at: order.scheduled_start_at,
              })
            : null,
        wishAt,
      },
    });
    return { orderId: order.id, orderNumber: order.order_number, mail };
  }

  /**
   * AUT-1887: staff may confirm another slot or bay. The request row carries the final window, so the order and the
   * confirmation mail (which reads the request) name the new time. Conflicts surface from the booking guard as 409.
   */
  private async applyWindowOverride(
    tx: Prisma.TransactionClient,
    tenantId: string,
    siteId: string,
    request: HeldRequest,
    dto: AcceptBookingRequestDto,
  ): Promise<HeldRequest> {
    const next = resolveWindow(request, dto);
    if (!next) {
      return request;
    }
    if (dto.bayId) {
      // The bay relation checks the tenant only: an active bay of this site is required, else the slot is not bookable.
      const bay = await tx.bay.findFirst({
        where: {
          id: dto.bayId,
          tenant_id: tenantId,
          site_id: siteId,
          is_active: true,
        },
        select: { id: true },
      });
      if (!bay) {
        throw slotTaken();
      }
    }
    const change = keepRequestedStart(request, next);
    await this.storeWindow(tx, tenantId, siteId, request.id, change);
    return { ...request, ...change };
  }

  private async storeWindow(
    tx: Prisma.TransactionClient,
    tenantId: string,
    siteId: string,
    requestId: string,
    next: Prisma.WorkshopBookingRequestUncheckedUpdateManyInput,
  ): Promise<void> {
    await tx.workshopBookingRequest.updateMany({
      where: { id: requestId, tenant_id: tenantId, site_id: siteId },
      data: next,
    });
  }

  async reject(
    requestId: string,
    dto: RejectBookingRequestDto,
    now = new Date(),
  ): Promise<BookingRequestDecisionResponseDto> {
    const note = dto.note?.trim() || undefined;
    if (dto.reason === WorkshopBookingRequestReason.OTHER && !note) {
      throw new BadRequestException({
        code: ONLINE_BOOKING_REJECT_NOTE_REQUIRED_CODE,
        message: 'A note for the customer is required for reason OTHER.',
      });
    }
    const tenantId = await this.tenantContext.getTenantId();
    const siteId = await this.siteContext.getSiteId();
    const mail: OnlineBookingEmailResult = await this.prisma.$transaction(
      async (tx) => {
        await lockSitesAndAssertActive(tx, tenantId, [siteId]);
        const request = await this.claim(tx, tenantId, siteId, requestId, now, {
          status: WorkshopBookingRequestStatus.REJECTED,
          reason: dto.reason,
        });
        return this.notifications.enqueueRejectedInTx(tx, {
          tenantId,
          siteId,
          requestId: request.id,
          reason: dto.reason,
          note,
        });
      },
    );
    await this.notifications.wakeUp(mail, tenantId);
    return { requestId, status: 'REJECTED', orderId: null, orderNumber: null };
  }

  /** ADR-0041 §4: guarded `HELD` transition; an expired hold is no longer decidable, whether or not the cron ran. */
  private async claim(
    tx: Prisma.TransactionClient,
    tenantId: string,
    siteId: string,
    requestId: string,
    now: Date,
    next: {
      status: WorkshopBookingRequestStatus;
      reason: WorkshopBookingRequestReason | null;
    },
  ): Promise<HeldRequest> {
    const decider = await this.resolveDecider(tx, tenantId);
    const claimed = await tx.workshopBookingRequest.updateMany({
      where: {
        id: requestId,
        tenant_id: tenantId,
        site_id: siteId,
        status: WorkshopBookingRequestStatus.HELD,
        hold_expires_at: { gt: now },
      },
      data: {
        status: next.status,
        reason: next.reason,
        decided_at: now,
        decided_by_user_id: decider?.id ?? null,
      },
    });
    if (claimed.count === 0) {
      const existing = await tx.workshopBookingRequest.findFirst({
        where: { id: requestId, tenant_id: tenantId, site_id: siteId },
        select: {
          status: true,
          hold_expires_at: true,
          order: { select: { id: true, order_number: true } },
        },
      });
      throw existing ? closedRequest(existing, now) : notFound();
    }
    const request = await tx.workshopBookingRequest.findFirstOrThrow({
      where: { id: requestId, tenant_id: tenantId, site_id: siteId },
    });
    if (!isHeld(request)) {
      throw notHeld();
    }
    // AUT-1892: both outcomes leave an audit entry naming the deciding user (the cron expiry does not come here).
    await this.audit.recordTenantMutation(
      {
        entityType: 'WorkshopBookingRequest',
        entityId: request.id,
        action: AuditLogAction.UPDATE,
        // An API key is no person; otherwise the audit service falls back to the signed-in user.
        actorUserId: isApiKeyPrincipal(
          this.tenantContext.getAuthenticatedUser(),
        )
          ? null
          : undefined,
        before: { status: WorkshopBookingRequestStatus.HELD },
        after: {
          status: next.status,
          reason: next.reason,
          decided_by_user_id: request.decided_by_user_id,
        },
      },
      tx,
    );
    return request;
  }

  /**
   * AUT-1892: the signed-in staff user as a `users` row (the principal carries the Firebase UID). An API-key
   * principal is not a person, so it stays empty.
   */
  private async resolveDecider(
    tx: Prisma.TransactionClient,
    tenantId: string,
  ): Promise<{ id: string } | null> {
    const user = this.tenantContext.getAuthenticatedUser();
    if (!user || isApiKeyPrincipal(user)) return null;
    const row = await tx.user.findFirst({
      where: { firebaseUid: user.userId, active_tenant_id: tenantId },
      select: { id: true },
    });
    return row;
  }

  /**
   * AUT-3778: a number other than the preferred one becomes the order's callback number. On the advisor's click it is
   * saved too, but only when the customer does not have it yet (AUT-4905).
   */
  private async applyRequesterPhone(
    tx: Prisma.TransactionClient,
    tenantId: string,
    requester: Parameters<typeof newRequesterPhone>[0],
    customer: { id: string; phone: string | null } | null,
    save: boolean | undefined,
  ): Promise<string | undefined> {
    const callbackPhone = newRequesterPhone(requester, customer);
    if (!callbackPhone) return undefined;
    if (save && customer) {
      const stored = await tx.customer.findFirst({
        where: { id: customer.id, tenant_id: tenantId },
        select: { phone: true, further_phones: true },
      });
      const unknownPhone = unknownRequesterPhone(requester, stored);
      if (unknownPhone) {
        await this.saveCustomerPhone(tx, tenantId, customer, unknownPhone);
      }
    }
    return callbackPhone;
  }

  /** AUT-3778: the advisor's explicit click; editing a customer needs its own permission on top of accept. */
  private async saveCustomerPhone(
    tx: Prisma.TransactionClient,
    tenantId: string,
    customer: { id: string; phone?: string | null },
    phone: string,
  ): Promise<void> {
    const user = this.tenantContext.getAuthenticatedUser();
    const access =
      this.permissionResolver && user?.userId
        ? await this.permissionResolver.resolve(user, {
            userId: user.userId,
            tenantId,
          })
        : legacyAccessOfRole(user?.role);
    if (!access?.permissions.has('customer.update')) {
      throw new ForbiddenException('Missing permission to edit the customer.');
    }
    await tx.customer.updateMany({
      where: { id: customer.id, tenant_id: tenantId },
      data: await lockedPreferredPhoneColumns(tx, tenantId, customer.id, phone),
    });
    await this.audit.recordTenantMutation(
      {
        entityType: 'Customer',
        entityId: customer.id,
        action: AuditLogAction.UPDATE,
        before: { phone: customer.phone ?? null },
        after: { phone },
      },
      tx,
    );
  }

  private async createOrder(
    tx: Prisma.TransactionClient,
    tenantId: string,
    siteId: string,
    dto: Parameters<typeof executeCreateOrder>[0]['dto'],
    billToCustomerId: string | null,
  ) {
    try {
      return await executeCreateOrder({
        tx,
        tenantId,
        siteId,
        dto,
        purpose: WorkshopOrderPurpose.CUSTOMER_REPAIR,
        vehicleId: dto.vehicleId,
        isScheduled: true,
        billToCustomerId,
        // An online request starts without a service adviser (AUT-4906).
        serviceAdvisorId: null,
        scheduleService: this.scheduleService,
        domainEventStore: this.domainEventStore,
        generateOrderNumber: (client) =>
          generateNextWorkshopOrderNumber(client, tenantId),
      });
    } catch (error) {
      // The booking guard names the order or online request that holds the bay; staff see a stable code instead.
      if (error instanceof ConflictException && isBayConflict(error)) {
        throw slotTaken();
      }
      throw error;
    }
  }

  private async resolveCustomer(
    tx: Prisma.TransactionClient,
    tenantId: string,
    request: HeldRequest,
    dto: AcceptBookingRequestDto,
  ): Promise<string> {
    if (dto.customerId) {
      await assertCustomerNotErased(tx, tenantId, dto.customerId);
      return dto.customerId;
    }
    // `createCustomer` is staff's explicit choice: it wins over an e-mail match (another person on a
    // shared address, AUT-3779) and over candidates.
    if (!dto.createCustomer) {
      const { exact, candidates } = await findCustomerMatch(
        tx,
        tenantId,
        request,
      );
      if (exact) {
        return exact.id;
      }
      if (candidates.length > 0) {
        throw customerCandidates(candidates);
      }
    }
    const values = newCustomerValues(request, dto.newCustomer);
    const company = dto.newCustomerCompany === true;
    assertCustomerNamePresent({
      type: company ? 'COMPANY' : 'PRIVATE',
      company_name: company ? values.companyName : null,
      first_name: values.firstName,
      last_name: values.lastName,
    });
    const created = await tx.customer.create({
      data: withPhoneDigits({
        tenant_id: tenantId,
        type: company ? 'COMPANY' : 'PRIVATE',
        company_name: company ? values.companyName : null,
        first_name: company ? '' : values.firstName,
        last_name: company ? '' : values.lastName,
        email: values.email,
        phone: values.phone,
        address_country: await resolveCompanyCountry(tx, tenantId),
      }),
      select: { id: true },
    });
    return created.id;
  }

  private async resolveVehicle(
    tx: Prisma.TransactionClient,
    tenantId: string,
    request: HeldRequest,
    customerId: string,
    dto: AcceptBookingRequestDto,
  ): Promise<string> {
    if (dto.vehicleId) {
      return dto.vehicleId;
    }
    const plate = acceptedPlate(request, dto);
    const own = await tx.vehicle.findFirst({
      where: {
        tenant_id: tenantId,
        plate_normalized: plate.key,
        OR: [{ customer_id: customerId }, { customer_id: null }],
      },
      select: { id: true },
    });
    if (own) {
      return own.id;
    }
    // Never duplicate a plate held by another customer: staff must decide explicitly.
    const foreign = await tx.vehicle.findFirst({
      where: {
        tenant_id: tenantId,
        plate_normalized: plate.key,
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: {
        id: true,
        plate: true,
        make: true,
        model: true,
        customer: {
          select: {
            first_name: true,
            last_name: true,
            company_name: true,
          },
        },
      },
    });
    if (foreign) {
      throw vehicleOwnerMismatch(foreign);
    }
    const created = await tx.vehicle.create({
      data: {
        tenant_id: tenantId,
        // AUT-1882: the customer's free text is not a make/model/year. Leave
        // them empty (year 0) so the vehicle reads as "incomplete" until the
        // Serviceberater completes it; never invent placeholder data.
        make: '',
        model: '',
        year: UNKNOWN_VEHICLE_YEAR,
        plate: plate.plate,
        plate_normalized: plate.stored,
      },
      select: { id: true },
    });
    await setOwnerInTx(
      tx,
      partyWriteContext(tenantId),
      created.id,
      customerId,
      VehicleRecordSource.MANUAL,
    );
    return created.id;
  }
}
