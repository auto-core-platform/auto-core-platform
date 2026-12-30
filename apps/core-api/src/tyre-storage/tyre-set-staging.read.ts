import type { WorkshopOrderStatus } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';
import { formatLocalDate } from '../workshop/workshop-planner.time.js';
import type { TyreShelfReturnDto } from './dto/tyre-prepare.dto.js';
import type { TyreSetResponseDto } from './dto/tyre-set.dto.js';

type StagingReader = Pick<PrismaService, 'tyreSetPreparation' | 'tyreSetEvent'>;

type Scope = { tenantId: string; siteId: string };

/** Booking one of these events after the tick means the wheels left the staging place. */
const PLACING_EVENTS = ['CHECK_IN', 'CHECK_OUT', 'MOVED'] as const;

/**
 * Prepared marks whose wheels still stand at the staging place: not undone, the set is still booked as stored and
 * nothing placed it since the tick.
 */
async function loadStaged(
  prisma: StagingReader,
  scope: Scope,
  setIds?: string[],
) {
  const rows = await prisma.tyreSetPreparation.findMany({
    where: {
      tenant_id: scope.tenantId,
      site_id: scope.siteId,
      unprepared_at: null,
      tyre_set: { tenant_id: scope.tenantId, status: 'IN_STORAGE' },
      ...(setIds ? { tyre_set_id: { in: setIds } } : {}),
    },
    select: {
      tyre_set_id: true,
      workshop_order_id: true,
      prepared_at: true,
      prepared_for_start_at: true,
      workshop_order: {
        select: {
          order_number: true,
          status: true,
          scheduled_start_at: true,
          vehicle: { select: { plate: true } },
        },
      },
      tyre_set: {
        select: {
          label: true,
          bin_label: true,
          location: { select: { code: true } },
        },
      },
    },
    orderBy: [{ prepared_at: 'asc' }, { id: 'asc' }],
  });
  if (rows.length === 0) return rows;
  const events = await prisma.tyreSetEvent.findMany({
    where: {
      tenant_id: scope.tenantId,
      tyre_set_id: { in: rows.map((row) => row.tyre_set_id) },
      event_type: { in: [...PLACING_EVENTS] },
      createdAt: { gt: rows[0].prepared_at },
    },
    select: { tyre_set_id: true, createdAt: true },
  });
  return rows.filter(
    (row) =>
      !events.some(
        (event) =>
          event.tyre_set_id === row.tyre_set_id &&
          event.createdAt > row.prepared_at,
      ),
  );
}

/** Why the prepared wheels are no longer needed: the order was cancelled or moved to a later day. */
export function shelfReturnReason(
  preparedFor: Date | null,
  order: { status: WorkshopOrderStatus; scheduled_start_at: Date | null },
  timeZone: string,
): TyreShelfReturnDto['reason'] | null {
  if (order.status === 'CANCELLED') return 'CANCELLED';
  if (order.status !== 'SCHEDULED' && order.status !== 'INTAKE') return null;
  if (!preparedFor) return null;
  const start = order.scheduled_start_at;
  const later =
    !start ||
    formatLocalDate(start, timeZone) > formatLocalDate(preparedFor, timeZone);
  return later ? 'MOVED' : null;
}

/** "Zurück ins Regal": one entry per staged set that no order needs any more. */
export async function loadShelfReturns(
  prisma: StagingReader,
  scope: Scope,
  timeZone: string,
): Promise<TyreShelfReturnDto[]> {
  const due = new Map<string, TyreShelfReturnDto>();
  const needed = new Set<string>();
  for (const row of await loadStaged(prisma, scope)) {
    const order = row.workshop_order;
    const reason = shelfReturnReason(
      row.prepared_for_start_at,
      order,
      timeZone,
    );
    if (!reason) {
      needed.add(row.tyre_set_id);
      continue;
    }
    // Ascending by tick: the latest one wins, so "Erledigt" closes the older ones too.
    due.set(row.tyre_set_id, {
      tyreSetId: row.tyre_set_id,
      workshopOrderId: row.workshop_order_id,
      orderNumber: order.order_number,
      plate: order.vehicle?.plate ?? null,
      setLabel: row.tyre_set.label,
      locationCode: row.tyre_set.location?.code ?? null,
      binLabel: row.tyre_set.bin_label,
      preparedAt: row.prepared_at.toISOString(),
      reason,
    });
  }
  return [...due.values()].filter((entry) => !needed.has(entry.tyreSetId));
}

/** Since when the wheels of each of these sets have been standing at the staging place. */
export async function loadPreparedSince(
  prisma: StagingReader,
  scope: Scope,
  setIds: string[],
): Promise<Map<string, string>> {
  const since = new Map<string, string>();
  if (setIds.length === 0) return since;
  for (const row of await loadStaged(prisma, scope, setIds)) {
    if (!since.has(row.tyre_set_id)) {
      since.set(row.tyre_set_id, row.prepared_at.toISOString());
    }
  }
  return since;
}

/** Adds `preparedSince` to the stored sets that are prepared; the others stay unchanged. */
export async function withPreparedSince<T extends TyreSetResponseDto>(
  prisma: StagingReader,
  scope: Scope,
  sets: T[],
): Promise<T[]> {
  const since = await loadPreparedSince(
    prisma,
    scope,
    sets.filter((set) => set.status === 'IN_STORAGE').map((set) => set.id),
  );
  return sets.map((set) => {
    const preparedSince = since.get(set.id);
    return preparedSince ? { ...set, preparedSince } : set;
  });
}

/** When the wheels of a set were last put back ("Erledigt" in the return list). */
export async function loadReturnedToShelfAt(
  prisma: Pick<PrismaService, 'tyreSetPreparation'>,
  scope: Scope,
  tyreSetId: string,
): Promise<string | null> {
  const row = await prisma.tyreSetPreparation.findFirst({
    where: {
      tenant_id: scope.tenantId,
      site_id: scope.siteId,
      tyre_set_id: tyreSetId,
      returned_at: { not: null },
    },
    select: { returned_at: true },
    orderBy: { returned_at: 'desc' },
  });
  return row?.returned_at?.toISOString() ?? null;
}
