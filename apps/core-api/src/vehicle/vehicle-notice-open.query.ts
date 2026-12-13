import { Prisma, VehicleNoticeStatus, VehicleNoticeType } from '@prisma/client';
import type {
  ListOpenVehicleNoticesQueryDto,
  OpenVehicleNoticeActionDto,
} from './dto/vehicle-notice.dto.js';
import { escapeLike } from '../common/utils/like-escape.util.js';
import { dateToDay } from './vehicle-party-date.util.js';

const ACTION_TYPES = [VehicleNoticeType.CAMPAIGN, VehicleNoticeType.RECALL];
/** Upper bound of the per-action cards; `actions_total` tells the client how many exist. */
export const MAX_SUMMARY_ACTIONS = 50;
const ACTION_GROUP_BY = ['external_ref', 'type', 'title'] as const;

/** Tenant, type, campaign code and vehicle scope shared by the case list and the per-action summary. */
export function openNoticeScope(
  tenantId: string,
  query: ListOpenVehicleNoticesQueryDto,
  vehicleFilter: { vehicle?: Prisma.VehicleWhereInput },
): Prisma.VehicleNoticeWhereInput {
  return {
    tenant_id: tenantId,
    type: query.type ? VehicleNoticeType[query.type] : { in: ACTION_TYPES },
    ...(query.action_ref
      ? { external_ref: query.action_ref }
      : query.external_ref
        ? {
            external_ref: {
              contains: escapeLike(query.external_ref),
              mode: 'insensitive',
            },
          }
        : {}),
    ...vehicleFilter,
  };
}

/** Without a state the list keeps its classic meaning: every unresolved case, planned or not. */
export function openNoticeStateFilter(
  state: ListOpenVehicleNoticesQueryDto['state'],
): Prisma.VehicleNoticeWhereInput {
  switch (state) {
    case 'DONE':
      return { status: VehicleNoticeStatus.DONE };
    case 'DISMISSED':
      return { status: VehicleNoticeStatus.DISMISSED };
    case 'PLANNED':
      return {
        status: VehicleNoticeStatus.OPEN,
        resolved_workshop_order_id: { not: null },
      };
    case 'OPEN':
      return {
        status: VehicleNoticeStatus.OPEN,
        resolved_workshop_order_id: null,
      };
    default:
      return { status: VehicleNoticeStatus.OPEN };
  }
}

type GroupKey = {
  external_ref: string | null;
  type: VehicleNoticeType;
  title: string;
};

const groupKey = (row: GroupKey) =>
  JSON.stringify([row.external_ref, row.type, row.title]);

/**
 * Counts per action (campaign code, type, title) over all states (finished actions left out by default, capped), aggregated in the database
 * with the tenant scope so the numbers do not depend on the loaded page.
 */
export async function summarizeOpenNoticeActions(
  prisma: Prisma.TransactionClient,
  scope: Prisma.VehicleNoticeWhereInput,
  state: ListOpenVehicleNoticesQueryDto['state'],
): Promise<{ actions: OpenVehicleNoticeActionDto[]; actions_total: number }> {
  const [byStatus, planned] = await Promise.all([
    prisma.vehicleNotice.groupBy({
      by: [...ACTION_GROUP_BY, 'status'],
      where: scope,
      _count: { _all: true },
      _min: { due_date: true },
    }),
    prisma.vehicleNotice.groupBy({
      by: [...ACTION_GROUP_BY],
      where: {
        ...scope,
        status: VehicleNoticeStatus.OPEN,
        resolved_workshop_order_id: { not: null },
      },
      _count: { _all: true },
    }),
  ]);
  const plannedByKey = new Map(
    planned.map((row) => [groupKey(row), row._count._all]),
  );
  const actions = new Map<string, OpenVehicleNoticeActionDto>();
  for (const row of byStatus) {
    const key = groupKey(row);
    const action = actions.get(key) ?? {
      external_ref: row.external_ref,
      type: row.type as 'CAMPAIGN' | 'RECALL',
      title: row.title,
      due_date: null,
      total: 0,
      open: 0,
      planned: plannedByKey.get(key) ?? 0,
      done: 0,
      dismissed: 0,
    };
    const count = row._count._all;
    action.total += count;
    if (row.status === VehicleNoticeStatus.OPEN) action.open += count;
    if (row.status === VehicleNoticeStatus.DONE) action.done += count;
    if (row.status === VehicleNoticeStatus.DISMISSED) action.dismissed += count;
    const due = dateToDay(row._min.due_date);
    if (due && (!action.due_date || due < action.due_date)) {
      action.due_date = due;
    }
    actions.set(key, action);
  }
  // `open` counts every unresolved case; planned ones are a subset shown separately.
  const relevant = [...actions.values()]
    .map((action) => ({ ...action, open: action.open - action.planned }))
    .filter((action) => {
      // Finished actions only show up when the resolved cases are asked for.
      if (state === 'DONE') return action.done > 0;
      if (state === 'DISMISSED') return action.dismissed > 0;
      return action.open + action.planned > 0;
    })
    .sort(
      (a, b) =>
        (a.external_ref ?? '').localeCompare(b.external_ref ?? '') ||
        a.title.localeCompare(b.title),
    );
  return {
    actions: relevant.slice(0, MAX_SUMMARY_ACTIONS),
    actions_total: relevant.length,
  };
}
