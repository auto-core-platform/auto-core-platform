import {
  ConflictException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  CostBearer,
  Prisma,
  WorkshopLineItemType,
  WorkshopOrderStatus,
  type TyreSeason,
  type TyreSetStatus,
  type TyreStorageSettings,
} from '@prisma/client';
import { OPEN_WORKSHOP_ORDER_STATUSES } from '../parts-requisition/parts-requisition-lifecycle.types.js';
import { storageFeeTexts } from './tyre-storage-fee-texts.js';
import type { TyreSwapSettingsSlice } from './tyre-storage-season.helpers.js';
import { assertNewLineNotBilled } from '../workshop/workshop-billed-lines.js';
import { lockAllTasksOfOrder } from '../workshop/workshop-order-tasks-lock.js';

type FeePeriodSettings = TyreSwapSettingsSlice &
  Pick<TyreStorageSettings, 'storage_fee_grace_weeks'>;

/** A check-in this many days before a swap day already belongs to the coming season. */
const CHECK_IN_LEAD_DAYS = 30;

export const STORAGE_FEE_ITEM_NO = 'EINL';

export type StorageFeePlan = {
  orderId: string;
  /** The season is decided from the stored set, inside the transaction. */
  settings: FeePeriodSettings;
  asOf: Date;
  cents: number;
  /** Own position text from the settings; null takes the default text. */
  customText: string | null;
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

type Season = { year: number; index: 0 | 1 };

/** The two swap days of a year in calendar order. */
function swapDays(settings: TyreSwapSettingsSlice) {
  const days = [
    {
      key: 'S',
      month: settings.summer_swap_month,
      day: settings.summer_swap_day,
    },
    {
      key: 'W',
      month: settings.winter_swap_month,
      day: settings.winter_swap_day,
    },
  ];
  return days.sort((a, b) => a.month - b.month || a.day - b.day);
}

function addDays(date: Date, days: number): Date {
  const result = new Date(date);
  result.setUTCDate(result.getUTCDate() + days);
  return result;
}

/** The season whose swap day is the last one on or before `date`. */
function seasonAt(settings: TyreSwapSettingsSlice, date: Date): Season {
  const today = (date.getUTCMonth() + 1) * 100 + date.getUTCDate();
  const started = swapDays(settings).filter(
    ({ month, day }) => month * 100 + day <= today,
  ).length;
  const year = date.getUTCFullYear();
  return started === 0
    ? { year: year - 1, index: 1 }
    : { year, index: started === 1 ? 0 : 1 };
}

const ordinal = ({ year, index }: Season) => year * 2 + index;

function seasonOfOrdinal(value: number): Season {
  return { year: Math.floor(value / 2), index: value % 2 === 0 ? 0 : 1 };
}

/** "YYYY-S" (summer swap day) or "YYYY-W" (winter swap day). */
function periodOf(settings: TyreSwapSettingsSlice, season: Season): string {
  return `${season.year}-${swapDays(settings)[season.index].key}`;
}

function periodOrdinal(
  settings: TyreSwapSettingsSlice,
  period: string,
): number {
  const [year, key] = period.split('-');
  const index = swapDays(settings).findIndex((day) => day.key === key);
  return Number(year) * 2 + index;
}

function swapDate(settings: TyreSwapSettingsSlice, season: Season): Date {
  const { month, day } = swapDays(settings)[season.index];
  return new Date(Date.UTC(season.year, month - 1, day));
}

/** The season a check-in at `now` is billed for. */
export function checkInFeePeriod(
  settings: TyreSwapSettingsSlice,
  now: Date,
): string {
  return periodOf(
    settings,
    seasonAt(settings, addDays(now, CHECK_IN_LEAD_DAYS)),
  );
}

/** The last season that opened for sets which stayed past its swap day and the grace period. */
function overdueSeason(settings: FeePeriodSettings, now: Date): Season {
  return seasonAt(
    settings,
    addDays(now, -7 * settings.storage_fee_grace_weeks),
  );
}

/**
 * The season whose fee a set stored since `storedSince` has to have paid at `now`. A fee covers one
 * stay up to the next swap: the season of the check-in, and a later one only once the set is still
 * stored after that swap day plus the grace period.
 */
export function stayFeePeriod(
  settings: FeePeriodSettings,
  storedSince: Date | null,
  now: Date,
): string {
  const overdue = overdueSeason(settings, now);
  if (!storedSince) return periodOf(settings, overdue);
  const checkIn = seasonAt(settings, addDays(storedSince, CHECK_IN_LEAD_DAYS));
  return periodOf(
    settings,
    ordinal(checkIn) > ordinal(overdue) ? checkIn : overdue,
  );
}

/** A billed season covers itself and everything before it. */
function coversPeriod(
  settings: TyreSwapSettingsSlice,
  billed: string | null,
  period: string,
): boolean {
  return (
    billed !== null &&
    periodOrdinal(settings, billed) >= periodOrdinal(settings, period)
  );
}

type OpenFeeSet = {
  status: TyreSetStatus;
  storedSince: Date | null;
  /** Season of the fee that still stands (see {@link billedStorageFeePeriod}). */
  billedPeriod: string | null;
};

/** Whether a fee billed now is due: for a stored set its stay, for any other the check-in. */
export function isStorageFeeOpen(
  settings: FeePeriodSettings & FeeSettingsSlice,
  set: OpenFeeSet,
  now: Date,
): boolean {
  if (settings.storage_fee_cents === null) return false;
  const due =
    set.status === 'IN_STORAGE'
      ? stayFeePeriod(settings, set.storedSince, now)
      : checkInFeePeriod(settings, now);
  return !coversPeriod(settings, set.billedPeriod, due);
}

/** Seasons from the overdue one on that a standing fee can name; older ones are always open. */
const COVERING_SEASONS = 6;

/**
 * The "fee open" filter as alternatives on the stored period and check-in date (the line state is
 * filtered by the caller); null while no fee is configured.
 */
export function feeOpenPeriodClauses(
  settings: FeePeriodSettings & FeeSettingsSlice,
  now: Date,
): Prisma.TyreSetWhereInput[] | null {
  if (settings.storage_fee_cents === null) return null;
  const first = ordinal(overdueSeason(settings, now));
  const covering = Array.from({ length: COVERING_SEASONS }, (_, step) => {
    const next = swapDate(settings, seasonOfOrdinal(first + step + 1));
    return {
      period: periodOf(settings, seasonOfOrdinal(first + step)),
      // A check-in from this day on belongs to the following season.
      laterStayFrom: addDays(next, -CHECK_IN_LEAD_DAYS),
    };
  });
  return [
    { storage_fee_period: null },
    { storage_fee_period: { notIn: covering.map((season) => season.period) } },
    ...covering.map(({ period, laterStayFrom }) => ({
      storage_fee_period: period,
      stored_since: { gte: laterStayFrom },
    })),
  ];
}

/** Season a check-in today is billed for; null while no fee is configured. */
export function feeOpenPeriod(
  settings: FeePeriodSettings & FeeSettingsSlice,
  asOf: Date,
): string | null {
  return settings.storage_fee_cents === null
    ? null
    : checkInFeePeriod(settings, asOf);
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
    settings,
    asOf,
    cents: settings.storage_fee_cents,
    customText: settings.storage_fee_description?.trim() || null,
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
  ownTaskTitle: string,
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
 * for the stay or a set that is not in storage. Returns the period to bill and the season of the set.
 */
async function claimStorageFee(
  tx: Prisma.TransactionClient,
  scope: { tenantId: string; siteId: string; tyreSetId: string },
  { settings, asOf }: StorageFeePlan,
): Promise<{ period: string; season: TyreSeason }> {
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
      season: true,
      stored_since: true,
      storage_fee_period: true,
      storage_fee_line: STORAGE_FEE_LINE_SELECT,
    },
  });
  if (set?.status !== 'IN_STORAGE') {
    throw new UnprocessableEntityException({ code: 'TYRE_FEE_SET_NOT_STORED' });
  }
  const period = stayFeePeriod(settings, set.stored_since, asOf);
  if (coversPeriod(settings, billedStorageFeePeriod(set), period)) {
    throw new ConflictException({
      code: 'TYRE_FEE_ALREADY_BILLED',
      message:
        'The storage fee of this tyre set is already billed for this season.',
    });
  }
  return { period, season: set.season };
}

/**
 * Call it first in a transaction that ends in `applyStorageFee`: a parts receipt or billing that holds a task waits for
 * the site or the order row, so the fee must not wait for a task while it holds one of them.
 */
export async function lockStorageFeeTasks(
  tx: Prisma.TransactionClient,
  tenantId: string,
  plan: Pick<StorageFeePlan, 'orderId'> | undefined,
): Promise<void> {
  if (plan) await lockAllTasksOfOrder(tx, { tenantId, orderId: plan.orderId });
}

/** Puts the fee on the order as a FEE line paid by the customer and remembers season and line on the set. No plan, no change. */
export async function applyStorageFee(
  tx: Prisma.TransactionClient,
  scope: { tenantId: string; siteId: string; tyreSetId: string },
  plan: StorageFeePlan | undefined,
): Promise<void> {
  if (!plan) return;
  const { tenantId, siteId, tyreSetId } = scope;
  const { period, season } = await claimStorageFee(tx, scope, plan);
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
  const tenant = await tx.tenant.findUnique({
    where: { id: tenantId },
    select: { default_locale: true },
  });
  const { taskTitle, description } = storageFeeTexts({
    language: tenant?.default_locale,
    customText: plan.customText,
    season,
    period,
  });
  const task = await findOrCreateStorageFeeTask(
    tx,
    tenantId,
    plan.orderId,
    taskTitle,
  );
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
      description,
      quantity: new Prisma.Decimal(1),
      unit_price: new Prisma.Decimal(plan.cents).div(100),
    },
    select: { id: true },
  });
  await tx.tyreSet.updateMany({
    where: { id: tyreSetId, tenant_id: tenantId },
    data: {
      storage_fee_period: period,
      storage_fee_line_item_id: line.id,
    },
  });
}
