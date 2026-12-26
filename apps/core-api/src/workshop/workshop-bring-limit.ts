import { ConflictException } from '@nestjs/common';
import {
  WorkshopOrderPurpose,
  WorkshopOrderStatus,
  type Prisma,
} from '@prisma/client';
import {
  effectiveBringAt,
  openWindowOf,
  type BringCalendar,
} from './workshop-bring-time.js';

/** AUT-4622: how many cars the advisers can receive per quarter hour and site. */

export const WORKSHOP_BRING_SLOT_FULL_CODE = 'WORKSHOP_BRING_SLOT_FULL';

const QUARTER_MS = 15 * 60_000;

function quarterOf(at: Date): number {
  return Math.floor(at.getTime() / QUARTER_MS) * QUARTER_MS;
}

type LimitInput = {
  tx: Prisma.TransactionClient;
  tenantId: string;
  siteId: string;
  /** The order being moved; it does not count against itself. */
  orderId?: string;
};

/** Bring times of the other customer cars received between `from` and `to`; key drops need no adviser. */
async function receivedBetween(
  { tx, tenantId, siteId, orderId }: LimitInput,
  from: Date,
  to: Date,
): Promise<number[]> {
  const range = { gte: from, lt: to };
  const rows = await tx.workshopOrder.findMany({
    where: {
      tenant_id: tenantId,
      site_id: siteId,
      ...(orderId ? { id: { not: orderId } } : {}),
      purpose: WorkshopOrderPurpose.CUSTOMER_REPAIR,
      status: { not: WorkshopOrderStatus.CANCELLED },
      key_drop: false,
      OR: [{ bring_at: range }, { bring_at: null, scheduled_start_at: range }],
    },
    select: { bring_at: true, scheduled_start_at: true },
  });
  return rows.flatMap(({ bring_at, scheduled_start_at }) =>
    scheduled_start_at
      ? [effectiveBringAt({ bring_at, scheduled_start_at }).getTime()]
      : [],
  );
}

type Wanted = {
  bringAt: Date;
  start: Date;
  limit: number;
  now: Date;
  /** A waiting customer comes at the start of the work, so there is no other time to offer. */
  customerWaits: boolean;
};

/** The next quarter hour with room up to the start of the work, else the nearest earlier one of that day; never past. */
async function nextFreeQuarter(
  input: LimitInput,
  wanted: Wanted,
  calendar: BringCalendar,
): Promise<Date | null> {
  const window = openWindowOf(wanted.bringAt, calendar);
  if (!window) return null;
  const taken = await receivedBetween(
    input,
    window.open,
    new Date(window.close.getTime() + QUARTER_MS),
  );
  const hasRoom = (slot: number) =>
    slot >= wanted.now.getTime() &&
    taken.filter((at) => quarterOf(new Date(at)) === slot).length <
      wanted.limit;
  const own = quarterOf(wanted.bringAt);
  const last = Math.min(wanted.start.getTime(), window.close.getTime());
  for (let slot = own + QUARTER_MS; slot <= last; slot += QUARTER_MS) {
    if (hasRoom(slot)) return new Date(slot);
  }
  for (
    let slot = own - QUARTER_MS;
    slot >= window.open.getTime();
    slot -= QUARTER_MS
  ) {
    if (hasRoom(slot)) return new Date(slot);
  }
  return null;
}

type BoundExecuteRaw = (
  query: TemplateStringsArray,
  ...values: unknown[]
) => Promise<unknown>;

/** Advisory lock only, no data is read or written; same pattern as the other workshop locks. */
async function lockBringQuarter(
  tx: Prisma.TransactionClient,
  key: string,
): Promise<void> {
  const executeRaw = tx['$executeRaw'].bind(tx) as BoundExecuteRaw;
  await executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}::text, 0))`;
}

/**
 * Throws 409 when the quarter hour is full. The transaction lock makes two bookings of the last place wait for each
 * other, so the second one sees the first and gets the question.
 */
export async function assertBringQuarterHasRoom(
  input: LimitInput,
  wanted: Wanted,
  calendar: BringCalendar,
): Promise<void> {
  const slot = quarterOf(wanted.bringAt);
  const key = `workshop-bring:${input.siteId}:${slot}`;
  await lockBringQuarter(input.tx, key);
  const taken = await receivedBetween(
    input,
    new Date(slot),
    new Date(slot + QUARTER_MS),
  );
  if (taken.length < wanted.limit) return;
  const next = wanted.customerWaits
    ? null
    : await nextFreeQuarter(input, wanted, calendar);
  throw new ConflictException({
    code: WORKSHOP_BRING_SLOT_FULL_CODE,
    message: 'No more cars can be received at this time.',
    bringAt: wanted.bringAt.toISOString(),
    nextBringAt: next?.toISOString(),
    limit: String(wanted.limit),
  });
}
