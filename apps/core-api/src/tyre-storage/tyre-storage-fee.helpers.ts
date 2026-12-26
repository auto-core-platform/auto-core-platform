import {
  ConflictException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  CostBearer,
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

/** A wheel change in a task title or labor text; ACP has no structured marker for it. */
const WHEEL_CHANGE_TEXT =
  /(?<![a-zäöüß])(?:(?:winter|sommer)[\s-]*)?(?:(?:räder|reifen|rad)[\s-]*(?:um)?(?:wechs|steck)|(?:wheel|tyre|tire)s?[\s-]*(?:change|swap))/i;

type FeeTaskCandidate = {
  id: string;
  title: string;
  cost_bearer: CostBearer;
  line_items: Array<{ description: string }>;
};

/** The wheel-change task, else the first task the customer pays; `tasks` in order. */
export function pickStorageFeeTask(
  tasks: FeeTaskCandidate[],
): FeeTaskCandidate | undefined {
  return (
    tasks.find((task) =>
      [task.title, ...task.line_items.map((line) => line.description)].some(
        (text) => WHEEL_CHANGE_TEXT.test(text),
      ),
    ) ?? tasks.find((task) => task.cost_bearer === CostBearer.CUSTOMER)
  );
}

/** The task that takes a fee; an own task when no task of the order fits. Also used by the courtesy car fee. */
export async function findOrCreateStorageFeeTask(
  tx: Prisma.TransactionClient,
  tenantId: string,
  orderId: string,
  ownTaskTitle: string = STORAGE_FEE_DEFAULT_DESCRIPTION,
): Promise<{ id: string }> {
  const tasks = await tx.workshopTask.findMany({
    where: { tenant_id: tenantId, workshop_order_id: orderId },
    orderBy: [{ sequence: 'asc' }, { createdAt: 'asc' }],
    select: {
      id: true,
      title: true,
      sequence: true,
      cost_bearer: true,
      line_items: {
        where: { type: WorkshopLineItemType.LABOR },
        select: { description: true },
      },
    },
  });
  return (
    pickStorageFeeTask(tasks) ??
    tx.workshopTask.create({
      data: {
        tenant_id: tenantId,
        workshop_order_id: orderId,
        title: ownTaskTitle,
        sequence: Math.max(0, ...tasks.map((task) => task.sequence)) + 1,
      },
      select: { id: true },
    })
  );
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

/** Puts the fee on the order as a FEE line paid by the customer and remembers season and line on the set. No plan, no change. */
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
  const task = await findOrCreateStorageFeeTask(tx, tenantId, plan.orderId);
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
  // The line names its payer: a warranty or internal task must not pass its own on.
  const payer = { cost_bearer: CostBearer.CUSTOMER };
  await assertNewLineNotBilled(tx, tenantId, task.id, payer);
  const line = await tx.workshopTaskLineItem.create({
    data: {
      ...payer,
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
