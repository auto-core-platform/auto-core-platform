import { ConflictException } from '@nestjs/common';
import { WorkshopOrderPurpose, type Prisma } from '@prisma/client';
import { assertBringQuarterHasRoom } from './workshop-bring-limit.js';
import {
  assertBringAtAllowed,
  bringAtShiftedWith,
  effectiveBringAt,
  ruleBringAt,
  type BringCalendar,
} from './workshop-bring-time.js';

/** AUT-4622: decides the bring-time columns of an appointment that is booked or moved. */

export const WORKSHOP_BRING_DECISION_REQUIRED_CODE =
  'WORKSHOP_BRING_DECISION_REQUIRED';

export type BringRequest = {
  /** A typed time; null goes back to the site default; undefined leaves it to the rule. */
  bringAt?: string | null;
  /** Undo of a move: puts back the time from before (null = none) without rule, question or limit. */
  restoreBringAt?: string | null;
  restoreBringManual?: boolean;
  /** Answer to the question a move asks about a typed time. */
  keepBringAt?: boolean;
  customerWaits?: boolean;
  keyDrop?: boolean;
  /** Answer to the question about a full quarter hour. */
  allowBringOverLimit?: boolean;
};

export type BringExisting = {
  scheduled_start_at: Date | null;
  bring_at: Date | null;
  bring_at_manual: boolean;
  customer_waits: boolean;
  key_drop: boolean;
};

export type BringColumns = {
  bring_at: Date | null;
  bring_at_manual: boolean;
  customer_waits: boolean;
  key_drop: boolean;
};

type BringSite = BringCalendar & {
  defaultTime: string | null;
  limit: number | null;
};

async function loadBringSite(
  tx: Prisma.TransactionClient,
  tenantId: string,
  siteId: string,
): Promise<BringSite> {
  const [site, holidays] = await Promise.all([
    tx.site.findFirst({
      where: { id: siteId, tenant_id: tenantId },
      select: {
        timezone: true,
        bring_time_default: true,
        bring_limit_per_quarter: true,
        openingHours: true,
      },
    }),
    tx.workshopHoliday.findMany({
      where: { tenant_id: tenantId, site_id: siteId },
    }),
  ]);
  return {
    timeZone: site?.timezone ?? 'Europe/Vienna',
    openingHours: site?.openingHours ?? [],
    holidays,
    defaultTime: site?.bring_time_default ?? null,
    limit: site?.bring_limit_per_quarter ?? null,
  };
}

type Choice = Pick<BringColumns, 'bring_at' | 'bring_at_manual'>;

/** The typed time as it would be after the move; null when none was typed. */
function movedTypedTime(
  existing: BringExisting | null,
  start: Date,
  timeZone: string,
): Date | null {
  if (!existing?.bring_at_manual || !existing.bring_at) return null;
  if (!existing.scheduled_start_at) return existing.bring_at;
  return bringAtShiftedWith({
    bringAt: existing.bring_at,
    from: existing.scheduled_start_at,
    to: start,
    timeZone,
  });
}

/** A move keeps a typed time only after the adviser said so. */
function typedChoice(
  request: BringRequest,
  existing: BringExisting | null,
  moved: { typed: Date | null; start: Date; rule: Date | null },
): Choice | null {
  if (request.bringAt) {
    return { bring_at: new Date(request.bringAt), bring_at_manual: true };
  }
  const { typed, start, rule } = moved;
  if (request.bringAt === null || !typed) return null;
  if (
    !request.keepBringAt &&
    existing?.scheduled_start_at?.getTime() !== start.getTime()
  ) {
    throw new ConflictException({
      code: WORKSHOP_BRING_DECISION_REQUIRED_CODE,
      message: 'The bring time was set by hand. Keep it or use the default?',
      bringAt: typed.toISOString(),
      defaultBringAt: (rule ?? start).toISOString(),
      canKeep: String(typed <= start),
    });
  }
  return { bring_at: typed, bring_at_manual: true };
}

function flagsOf(request: BringRequest, existing: BringExisting | null) {
  return {
    waits: request.customerWaits ?? existing?.customer_waits ?? false,
    keyDrop: request.keyDrop ?? existing?.key_drop ?? false,
  };
}

/** Whether the request can change when the customer is expected; otherwise the stored values stay untouched. */
function isUntouched(
  request: BringRequest,
  existing: BringExisting | null,
  start: Date,
): boolean {
  return (
    existing?.scheduled_start_at?.getTime() === start.getTime() &&
    request.bringAt === undefined &&
    request.customerWaits === undefined &&
    request.keyDrop === undefined
  );
}

/** With the same start the customer keeps the time already told, also when only a mark changes. */
function keepsToldTime(
  request: BringRequest,
  existing: BringExisting | null,
  start: Date,
): existing is BringExisting {
  return (
    request.bringAt === undefined &&
    existing?.scheduled_start_at?.getTime() === start.getTime() &&
    !existing.customer_waits
  );
}

function restoredColumns(
  restoreBringAt: string | null,
  request: BringRequest,
  start: Date,
  calendar: BringCalendar,
): BringColumns {
  const bringAt = restoreBringAt ? new Date(restoreBringAt) : null;
  // It was accepted before, so the opening hours are not asked again.
  if (bringAt) {
    assertBringAtAllowed({ bringAt, start, keyDrop: true, calendar });
  }
  return {
    bring_at: bringAt,
    bring_at_manual: Boolean(bringAt && request.restoreBringManual),
    customer_waits: request.customerWaits ?? false,
    key_drop: request.keyDrop ?? false,
  };
}

function resolveColumns(
  request: BringRequest,
  existing: BringExisting | null,
  start: Date,
  site: BringSite,
  now: Date,
): BringColumns {
  const { waits, keyDrop } = flagsOf(request, existing);
  const none = { bring_at: null, bring_at_manual: false, key_drop: false };
  if (waits) return { ...none, customer_waits: true };
  const rule = ruleBringAt({
    start,
    defaultTime: site.defaultTime,
    customerWaits: false,
    calendar: site,
    now,
  });
  const typed = typedChoice(request, existing, {
    typed: movedTypedTime(existing, start, site.timeZone),
    start,
    rule,
  });
  if (!typed?.bring_at) {
    const bring_at = keepsToldTime(request, existing, start)
      ? existing.bring_at
      : rule;
    return { ...none, bring_at, customer_waits: false, key_drop: keyDrop };
  }
  assertBringAtAllowed({
    bringAt: typed.bring_at,
    start,
    keyDrop,
    calendar: site,
  });
  return { ...typed, customer_waits: false, key_drop: keyDrop };
}

/** True when the adviser is booking a time that was not booked for this car before. */
function takesNewPlace(
  columns: BringColumns,
  existing: BringExisting | null,
  start: Date,
): boolean {
  if (columns.key_drop) return false;
  if (!existing?.scheduled_start_at) return true;
  const before = effectiveBringAt({
    bring_at: existing.bring_at,
    scheduled_start_at: existing.scheduled_start_at,
  });
  const after = effectiveBringAt({
    bring_at: columns.bring_at,
    scheduled_start_at: start,
  });
  return existing.key_drop || before.getTime() !== after.getTime();
}

export async function planBringTime(input: {
  tx: Prisma.TransactionClient;
  tenantId: string;
  siteId: string;
  orderId?: string;
  purpose: WorkshopOrderPurpose;
  /** Start of the work after the booking or move. */
  start: Date;
  existing: BringExisting | null;
  request: BringRequest;
  now?: Date;
}): Promise<BringColumns | Record<string, never>> {
  const { tx, tenantId, siteId, start, request } = input;
  // Without a start nothing is booked (car taken along, AUT-4621): stored bring values are of the last visit.
  const existing = input.existing?.scheduled_start_at ? input.existing : null;
  const { restoreBringAt } = request;
  if (restoreBringAt === undefined && isUntouched(request, existing, start)) {
    return {};
  }
  const site = await loadBringSite(tx, tenantId, siteId);
  if (restoreBringAt !== undefined) {
    return restoredColumns(restoreBringAt, request, start, site);
  }
  const now = input.now ?? new Date();
  const columns = resolveColumns(request, existing, start, site, now);
  if (
    site.limit !== null &&
    !request.allowBringOverLimit &&
    input.purpose === WorkshopOrderPurpose.CUSTOMER_REPAIR &&
    takesNewPlace(columns, existing, start)
  ) {
    await assertBringQuarterHasRoom(
      { tx, tenantId, siteId, orderId: input.orderId },
      {
        bringAt: effectiveBringAt({
          bring_at: columns.bring_at,
          scheduled_start_at: start,
        }),
        start,
        limit: site.limit,
        now,
        customerWaits: columns.customer_waits,
      },
      site,
    );
  }
  return columns;
}

/** A new order has a bring time only when it is booked into a slot. */
export async function planNewOrderBringTime(
  input: Omit<Parameters<typeof planBringTime>[0], 'start' | 'existing'> & {
    booked: { start: Date } | null;
  },
): Promise<BringColumns | Record<string, never> | undefined> {
  const { booked, ...rest } = input;
  if (!booked) return undefined;
  return planBringTime({ ...rest, start: booked.start, existing: null });
}
