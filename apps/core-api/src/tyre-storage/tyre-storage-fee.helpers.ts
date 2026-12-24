import {
  ConflictException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  Prisma,
  WorkshopLineItemType,
  WorkshopOrderStatus,
  type TyreStorageSettings,
} from '@prisma/client';
import { OPEN_WORKSHOP_ORDER_STATUSES } from '../parts-requisition/parts-requisition-lifecycle.types.js';
import type { TyreSwapSettingsSlice } from './tyre-storage-season.helpers.js';
import { assertNewLineNotBilled } from '../workshop/workshop-billed-lines.js';

type FeePeriodSettings = TyreSwapSettingsSlice &
  Pick<TyreStorageSettings, 'due_for_swap_days'>;

export const STORAGE_FEE_ITEM_NO = 'EINL';
export const STORAGE_FEE_DEFAULT_DESCRIPTION = 'Reifeneinlagerung';

export type StorageFeePlan = {
  orderId: string;
  period: string;
  cents: number;
  description: string;
};

type FeeSettingsSlice = Pick<
  TyreStorageSettings,
  'storage_fee_cents' | 'storage_fee_description'
>;

/** What tells whether the billed fee still stands: its line and that line's order. */
export const STORAGE_FEE_LINE_SELECT = {
  select: {
    workshop_task: {
      select: { workshop_order: { select: { status: true } } },
    },
  },
} satisfies Prisma.WorkshopTaskLineItemDefaultArgs;

export type StorageFeeState = {
  storage_fee_period: string | null;
  storage_fee_line?: Prisma.WorkshopTaskLineItemGetPayload<
    typeof STORAGE_FEE_LINE_SELECT
  > | null;
};

/** Season with a valid fee; null once the line is removed or its order is cancelled. */
export function billedStorageFeePeriod(set: StorageFeeState): string | null {
  const status = set.storage_fee_line?.workshop_task.workshop_order.status;
  return status && status !== WorkshopOrderStatus.CANCELLED
    ? set.storage_fee_period
    : null;
}

/**
 * Storage season of `asOf`: "YYYY-S" from the summer swap day, "YYYY-W" from the winter swap day,
 * so a fee is billed once per swap period whatever the tyre season of the set is.
 * A period starts `due_for_swap_days` before its swap day, when sets become due, so a check-in in the
 * run-up to the swap already belongs to the season it is going into.
 */
export function storageFeePeriod(
  settings: FeePeriodSettings,
  now: Date,
): string {
  const asOf = new Date(now);
  asOf.setUTCDate(asOf.getUTCDate() + settings.due_for_swap_days);
  const year = asOf.getUTCFullYear();
  const today = (asOf.getUTCMonth() + 1) * 100 + asOf.getUTCDate();
  const starts = [
    {
      key: 'S',
      md: settings.summer_swap_month * 100 + settings.summer_swap_day,
    },
    {
      key: 'W',
      md: settings.winter_swap_month * 100 + settings.winter_swap_day,
    },
  ].sort((a, b) => a.md - b.md);
  const started = starts.filter((start) => start.md <= today);
  if (started.length > 0) {
    return `${year}-${started[started.length - 1].key}`;
  }
  return `${year - 1}-${starts[starts.length - 1].key}`;
}

/** Period used by the "fee open" filter; null while no fee is configured. */
export function feeOpenPeriod(
  settings: FeePeriodSettings & FeeSettingsSlice,
  asOf: Date,
): string | null {
  return settings.storage_fee_cents === null
    ? null
    : storageFeePeriod(settings, asOf);
}

/** Validates a "bill the fee" request against the settings; throws before anything is written. */
export function planStorageFee(params: {
  settings: FeePeriodSettings & FeeSettingsSlice;
  orderId: string | undefined;
  asOf: Date;
}): StorageFeePlan {
  const { settings, orderId, asOf } = params;
  if (!orderId) {
    throw new UnprocessableEntityException({ code: 'TYRE_FEE_ORDER_REQUIRED' });
  }
  if (settings.storage_fee_cents === null) {
    throw new UnprocessableEntityException({ code: 'TYRE_FEE_NOT_CONFIGURED' });
  }
  return {
    orderId,
    period: storageFeePeriod(settings, asOf),
    cents: settings.storage_fee_cents,
    description:
      settings.storage_fee_description?.trim() ||
      STORAGE_FEE_DEFAULT_DESCRIPTION,
  };
}

/**
 * Locks the set row, so parallel requests (double click) queue here, and refuses a second valid fee
 * for the season or a set that is not in storage.
 */
async function claimStorageFee(
  tx: Prisma.TransactionClient,
  scope: { tenantId: string; siteId: string; tyreSetId: string },
  period: string,
): Promise<void> {
  const where = {
    id: scope.tyreSetId,
    tenant_id: scope.tenantId,
    site_id: scope.siteId,
  };
  await tx.tyreSet.updateMany({ where, data: { updatedAt: new Date() } });
  const set = await tx.tyreSet.findFirst({
    where,
    select: {
      status: true,
      storage_fee_period: true,
      storage_fee_line: STORAGE_FEE_LINE_SELECT,
    },
  });
  if (set?.status !== 'IN_STORAGE') {
    throw new UnprocessableEntityException({ code: 'TYRE_FEE_SET_NOT_STORED' });
  }
  if (billedStorageFeePeriod(set) === period) {
    throw new ConflictException({
      code: 'TYRE_FEE_ALREADY_BILLED',
      message:
        'The storage fee of this tyre set is already billed for this season.',
    });
  }
}

/** Puts the fee on the order as a FEE line (first task, created when missing) and remembers season and line on the set. No plan, no change. */
export async function applyStorageFee(
  tx: Prisma.TransactionClient,
  scope: { tenantId: string; siteId: string; tyreSetId: string },
  plan: StorageFeePlan | undefined,
): Promise<void> {
  if (!plan) return;
  const { tenantId, siteId, tyreSetId } = scope;
  await claimStorageFee(tx, scope, plan.period);
  const order = await tx.workshopOrder.findFirst({
    where: { id: plan.orderId, tenant_id: tenantId, site_id: siteId },
    select: { status: true },
  });
  if (
    !order ||
    !(OPEN_WORKSHOP_ORDER_STATUSES as readonly WorkshopOrderStatus[]).includes(
      order.status,
    )
  ) {
    throw new UnprocessableEntityException({ code: 'TYRE_FEE_ORDER_NOT_OPEN' });
  }
  const task =
    (await tx.workshopTask.findFirst({
      where: { tenant_id: tenantId, workshop_order_id: plan.orderId },
      orderBy: { createdAt: 'asc' },
      select: { id: true },
    })) ??
    (await tx.workshopTask.create({
      data: {
        tenant_id: tenantId,
        workshop_order_id: plan.orderId,
        title: 'General Service',
      },
      select: { id: true },
    }));
  // The fee is a line change: an editor still holding the old version must get the conflict, not drop the line.
  await tx.workshopTask.updateMany({
    where: {
      id: task.id,
      tenant_id: tenantId,
      workshop_order: { site_id: siteId },
    },
    data: { line_items_version: { increment: 1 } },
  });
  // After the update above, which locks the task row.
  await assertNewLineNotBilled(tx, tenantId, task.id);
  const line = await tx.workshopTaskLineItem.create({
    data: {
      tenant_id: tenantId,
      workshop_task_id: task.id,
      type: WorkshopLineItemType.FEE,
      item_no: STORAGE_FEE_ITEM_NO,
      description: plan.description,
      quantity: new Prisma.Decimal(1),
      unit_price: new Prisma.Decimal(plan.cents).div(100),
    },
    select: { id: true },
  });
  await tx.tyreSet.updateMany({
    where: { id: tyreSetId, tenant_id: tenantId },
    data: {
      storage_fee_period: plan.period,
      storage_fee_line_item_id: line.id,
    },
  });
}
