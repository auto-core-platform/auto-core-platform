import { ConflictException, NotFoundException } from '@nestjs/common';
import {
  AuditActorType,
  AuditLogAction,
  CostBearer,
  PriceSource,
  Prisma,
  WorkshopLineItemType,
} from '@prisma/client';
import { TenantContextStorage } from '../common/services/tenant-context.storage.js';
import {
  approvedLineIds,
  PAID_BY_THIRD_PARTY,
  paidFromSettings,
} from '../invoices/payer/third-party-payer.js';
import { billedLineIds, guardBilledLines } from './workshop-billed-lines.js';
import {
  assertTaskPayerChange,
  taskPayerFields,
} from './workshop-cost-bearer.helpers.js';
import {
  loadNewPrices,
  loadPricedTask,
  PAYER_CHANGE_AUDIT_SOURCE as AUDIT_SOURCE,
  type PayerTarget,
  type PricedTask,
  type PriceHistory,
  type TaskPriceScope,
} from './workshop-payer-prices.load.js';
import {
  columnsForChoice,
  followsPayer,
  planLines,
  planStateHash,
  taskTotals,
  type LinePriceState,
  type PayerPriceLine,
  type PlannedLine,
  type PriceChoice,
} from './workshop-payer-prices.plan.js';

export const PAYER_CHANGE_STALE_CODE = 'WORKSHOP_PAYER_CHANGE_STALE';

export type PayerChangeRequest = {
  costBearer?: CostBearer;
  payerCustomerId?: string | null;
};

export type PriceDecision = {
  choice: PriceChoice;
  recalculateManual?: boolean;
  state: string;
  changeId: string;
};

function stale(): ConflictException {
  return new ConflictException({
    code: PAYER_CHANGE_STALE_CODE,
    message:
      'The task was changed in the meantime. Nothing was changed; check the current state.',
  });
}

function targetOf(task: PricedTask, request: PayerChangeRequest): PayerTarget {
  const payer = taskPayerFields(request).payer_customer_id;
  return {
    costBearer: request.costBearer ?? task.cost_bearer,
    payerCustomerId: payer === undefined ? task.payer_customer_id : payer,
  };
}

async function requireTask(
  tx: Prisma.TransactionClient,
  scope: TaskPriceScope,
): Promise<PricedTask> {
  const task = await loadPricedTask(tx, scope);
  if (!task) throw new NotFoundException('Task not found for this order');
  return task;
}

/** What a payer change would do to the prices of one task. */
export async function planPayerChange(
  tx: Prisma.TransactionClient,
  scope: TaskPriceScope,
  request: PayerChangeRequest,
) {
  const task = await requireTask(tx, scope);
  const target = targetOf(task, request);
  const billed = await billedLineIds(tx, scope.tenantId, scope.orderId);
  const changesPayer =
    target.costBearer !== task.cost_bearer ||
    target.payerCustomerId !== task.payer_customer_id;
  const lines = changesPayer
    ? task.line_items.filter(
        (line) => followsPayer(line) && !billed.has(line.id),
      )
    : [];
  const prices = await loadNewPrices(tx, scope, task, target, lines);
  const planned = planLines(task.line_items, prices);
  // A payer's rate with no customer price to go back to: said in the dialog instead of staying unnoticed.
  const unresolved =
    target.costBearer === CostBearer.CUSTOMER
      ? lines.filter(
          (line) =>
            line.type === WorkshopLineItemType.LABOR &&
            line.price_source === PriceSource.GROUP_RULE &&
            !prices.has(line.id),
        )
      : [];
  return {
    task,
    target,
    changesPayer,
    unresolved,
    planned,
    state: planStateHash({
      costBearer: task.cost_bearer,
      payerCustomerId: task.payer_customer_id,
      lineItemsVersion: task.line_items_version,
      planned,
    }),
  };
}

const amount = (value: Prisma.Decimal) => value.toFixed(2);

function discountPercent(line: {
  line_discount_type: string | null;
  line_discount_value: Prisma.Decimal | null;
}) {
  return line.line_discount_type === 'PERCENTAGE' && line.line_discount_value
    ? amount(line.line_discount_value)
    : null;
}

function previewLine({ line, next, manual }: PlannedLine) {
  return {
    lineId: line.id,
    itemNo: line.item_no,
    description: line.description,
    manual,
    oldUnitPrice: amount(line.unit_price),
    newUnitPrice: amount(next.unit_price),
    oldDiscountPercent: discountPercent(line),
    newDiscountPercent: discountPercent(next),
  };
}

export async function previewPayerChange(
  tx: Prisma.TransactionClient,
  scope: TaskPriceScope,
  request: PayerChangeRequest,
) {
  const plan = await planPayerChange(tx, scope, request);
  const { oldTotal, newTotal } = taskTotals(plan.task.line_items, plan.planned);
  return {
    state: plan.state,
    lines: plan.planned.map(previewLine),
    unresolved: plan.unresolved.map((line) => ({
      lineId: line.id,
      description: line.description,
      unitPrice: amount(line.unit_price),
    })),
    oldTotal,
    newTotal,
    newTotalWithManual: taskTotals(plan.task.line_items, plan.planned, true)
      .newTotal,
  };
}

async function writeLines(
  tx: Prisma.TransactionClient,
  tenantId: string,
  writes: Map<string, Partial<LinePriceState>>,
) {
  for (const [id, data] of writes) {
    await tx.workshopTaskLineItem.updateMany({
      where: { id, tenant_id: tenantId },
      data,
    });
  }
  // As every line writer does: an editor holding the old list must reload, not send the old prices back.
  if (writes.size > 0) {
    await tx.workshopTask.updateMany({
      where: {
        tenant_id: tenantId,
        line_items: { some: { id: { in: [...writes.keys()] } } },
      },
      data: { line_items_version: { increment: 1 } },
    });
  }
}

const PRICE_COLUMNS = [
  'unit_price',
  'gross_unit_price',
  'line_discount_type',
  'line_discount_value',
  'price_source',
  'price_group_code',
  'price_rule_id',
  'price_rule_name',
  'priced_at',
] as const;

type StoredPrice = Record<(typeof PRICE_COLUMNS)[number], string | null>;

function storedPrice(line: PayerPriceLine): StoredPrice {
  return Object.fromEntries(
    PRICE_COLUMNS.map((column) => {
      const value = line[column];
      if (value === null) return [column, null];
      return [
        column,
        value instanceof Date ? value.toISOString() : value.toString(),
      ];
    }),
  ) as StoredPrice;
}

type TaskPayer = {
  cost_bearer: CostBearer;
  payer_customer_id: string | null;
  warranty_claim_id?: string | null;
};

type UndoSnapshot = {
  change_id: string;
  task_id: string;
  before: TaskPayer;
  after: TaskPayer;
  lines: Array<{ id: string; before: StoredPrice; after: StoredPrice }>;
};

const payerName = (task: PricedTask): string | null => {
  const payer = task.payer_customer;
  if (!payer) return null;
  return (
    payer.company_name ||
    [payer.first_name, payer.last_name].filter(Boolean).join(' ') ||
    null
  );
};

type ChangedPrice = {
  old: PayerPriceLine;
  line: PayerPriceLine;
  before: StoredPrice;
  after: StoredPrice;
};

function changedPrices(before: PricedTask, after: PricedTask): ChangedPrice[] {
  const previous = new Map(before.line_items.map((line) => [line.id, line]));
  return after.line_items.flatMap((line) => {
    const old = previous.get(line.id);
    if (!old) return [];
    const [a, b] = [storedPrice(old), storedPrice(line)];
    return PRICE_COLUMNS.some((column) => a[column] !== b[column])
      ? [{ old, line, before: a, after: b }]
      : [];
  });
}

/** History text: "ITEMNO: 100.00; ..." for the lines whose unit price changed. */
function priceList(changed: ChangedPrice[], side: 'old' | 'line') {
  const list = changed
    .filter((entry) => !entry.old.unit_price.equals(entry.line.unit_price))
    .map(
      (entry) =>
        `${entry[side].item_no || entry[side].description}: ${amount(entry[side].unit_price)}`,
    )
    .join('; ');
  return list || null;
}

const payerOf = (task: PricedTask) => ({
  cost_bearer: task.cost_bearer,
  payer_customer_id: task.payer_customer_id,
  warranty_claim_id: task.warranty_claim_id,
});

const historyValues = (
  task: PricedTask,
  changed: ChangedPrice[],
  side: 'old' | 'line',
) => ({
  moved_to_cost_bearer: task.cost_bearer,
  payer_name: payerName(task),
  line_prices: priceList(changed, side),
});

function undoSnapshot(
  changeId: string,
  taskId: string,
  before: PricedTask,
  after: PricedTask,
  changed: ChangedPrice[],
): UndoSnapshot {
  return {
    change_id: changeId,
    task_id: taskId,
    before: payerOf(before),
    after: payerOf(after),
    lines: changed.map((entry) => ({
      id: entry.line.id,
      before: entry.before,
      after: entry.after,
    })),
  };
}

/** Who made the change, as the audit log stores it. */
function requestActor() {
  const user = TenantContextStorage.getUser();
  const meta = TenantContextStorage.getRequestMeta();
  return {
    actor_user_id: user?.userId,
    actor_role: user?.role,
    actor_type: user ? AuditActorType.USER : AuditActorType.SYSTEM,
    request_id: meta?.auditCorrelationId ?? meta?.requestId,
  };
}

async function writeHistory(
  tx: Prisma.TransactionClient,
  scope: TaskPriceScope,
  before: PricedTask,
  after: PricedTask,
  changeId: string | null,
) {
  const changed = changedPrices(before, after);
  const snapshot = changeId
    ? undoSnapshot(changeId, scope.taskId, before, after, changed)
    : null;
  await tx.auditLog.create({
    data: {
      tenant_id: scope.tenantId,
      entity_type: 'WorkshopOrder',
      entity_id: scope.orderId,
      action: AuditLogAction.UPDATE,
      ...requestActor(),
      source: AUDIT_SOURCE,
      before: historyValues(before, changed, 'old'),
      after: {
        ...historyValues(after, changed, 'line'),
        ...(snapshot ? { undo_snapshot: snapshot } : {}),
      },
      changed_fields: ['moved_to_cost_bearer', 'payer_name', 'line_prices'],
    },
  });
}

/**
 * Changes payer and prices of one task in the caller's transaction. `update` writes the task itself; it runs
 * after the new prices were worked out, so they are compared with what the user saw.
 */
export async function changePayerWithPrices(
  tx: Prisma.TransactionClient,
  scope: TaskPriceScope,
  request: PayerChangeRequest & { priceDecision?: PriceDecision },
  update: () => Promise<void>,
): Promise<void> {
  const { priceDecision } = request;
  if (
    request.costBearer === undefined &&
    request.payerCustomerId === undefined
  ) {
    return update();
  }
  const plan = await planPayerChange(tx, scope, request);
  if (priceDecision && priceDecision.state !== plan.state) throw stale();
  if (!plan.changesPayer) return update();
  await update();
  await writeLines(
    tx,
    scope.tenantId,
    columnsForChoice(plan.planned, {
      choice: priceDecision?.choice,
      recalculateManual: priceDecision?.recalculateManual,
      paidByThirdParty: PAID_BY_THIRD_PARTY.includes(plan.target.costBearer),
    }),
  );
  await writeHistory(
    tx,
    scope,
    plan.task,
    await requireTask(tx, scope),
    priceDecision?.changeId ?? null,
  );
}

async function loadSnapshot(
  tx: Prisma.TransactionClient,
  scope: TaskPriceScope,
  changeId: string,
): Promise<UndoSnapshot> {
  const row = await tx.auditLog.findFirst({
    where: {
      tenant_id: scope.tenantId,
      entity_type: 'WorkshopOrder',
      entity_id: scope.orderId,
      source: AUDIT_SOURCE,
      after: { path: ['undo_snapshot', 'change_id'], equals: changeId },
    },
    select: { after: true },
  });
  const snapshot = (row?.after as { undo_snapshot?: UndoSnapshot } | null)
    ?.undo_snapshot;
  if (!snapshot || snapshot.task_id !== scope.taskId) {
    throw new NotFoundException('Payer change not found');
  }
  return snapshot;
}

/** Nothing is restored when payer or a changed line is no longer what the change left behind. */
function assertUnchangedSince(task: PricedTask, snapshot: UndoSnapshot) {
  const lines = new Map(task.line_items.map((line) => [line.id, line]));
  const same =
    task.cost_bearer === snapshot.after.cost_bearer &&
    task.payer_customer_id === snapshot.after.payer_customer_id &&
    snapshot.lines.every((entry) => {
      const line = lines.get(entry.id);
      if (!line) return false;
      const now = storedPrice(line);
      return PRICE_COLUMNS.every(
        (column) => now[column] === entry.after[column],
      );
    });
  if (!same) throw stale();
}

function restoredColumns(price: StoredPrice) {
  const decimal = (value: string | null) =>
    value === null ? null : new Prisma.Decimal(value);
  return {
    unit_price: new Prisma.Decimal(price.unit_price!),
    gross_unit_price: decimal(price.gross_unit_price),
    line_discount_type:
      price.line_discount_type as LinePriceState['line_discount_type'],
    line_discount_value: decimal(price.line_discount_value),
    price_source: price.price_source as PriceSource | null,
    price_group_code: price.price_group_code,
    price_rule_id: price.price_rule_id,
    price_rule_name: price.price_rule_name,
    priced_at: price.priced_at ? new Date(price.priced_at) : null,
  };
}

/** "Rückgängig": payer, prices, discounts and price source exactly as before the change. */
export async function undoPayerChange(
  tx: Prisma.TransactionClient,
  scope: TaskPriceScope,
  changeId: string,
): Promise<void> {
  const snapshot = await loadSnapshot(tx, scope, changeId);
  const before = await requireTask(tx, scope);
  assertUnchangedSince(before, snapshot);
  await assertTaskPayerChange(tx, scope.tenantId, scope.taskId, {
    costBearer: snapshot.before.cost_bearer,
    payerCustomerId: snapshot.before.payer_customer_id,
  });
  await guardBilledLines(tx, scope.tenantId, scope.taskId, async () => {
    await tx.workshopTask.updateMany({
      where: { id: scope.taskId, tenant_id: scope.tenantId },
      data: snapshot.before,
    });
    await writeLines(
      tx,
      scope.tenantId,
      new Map(
        snapshot.lines.map((entry) => [
          entry.id,
          restoredColumns(entry.before),
        ]),
      ),
    );
  });
  await writeHistory(tx, scope, before, await requireTask(tx, scope), null);
}

/**
 * Hourly lines ACP has not priced that a warranty or goodwill payer pays in full: lines of such a task, and lines
 * with a payer of their own. A shared goodwill line keeps the shop price; invoicing splits it (AUT-644).
 */
function unpricedPaidLines(): Prisma.WorkshopTaskWhereInput[] {
  const hourly = { type: WorkshopLineItemType.LABOR, priced_at: null };
  return [
    {
      cost_bearer: { in: PAID_BY_THIRD_PARTY },
      line_items: { some: { ...hourly, cost_bearer: null } },
    },
    {
      line_items: {
        some: {
          ...hourly,
          cost_bearer: { in: PAID_BY_THIRD_PARTY },
          OR: [{ customer_share_pct: null }, { customer_share_pct: 0 }],
        },
      },
    },
  ];
}

function unpricedPaidLabor(order: OrderScope): Prisma.WorkshopTaskWhereInput {
  return {
    tenant_id: order.tenantId,
    workshop_order_id: order.orderId,
    workshop_order: { site_id: order.siteId },
    OR: unpricedPaidLines(),
  };
}

type OrderScope = Omit<TaskPriceScope, 'taskId'>;

/** Lets a writer outside a transaction skip opening one for the rate sync. */
export async function needsPayerLaborRates(
  db: Pick<Prisma.TransactionClient, 'workshopTask'>,
  order: OrderScope,
): Promise<boolean> {
  return (await db.workshopTask.count({ where: unpricedPaidLabor(order) })) > 0;
}

/** The payer who pays this line in full, else null. */
function paidInFullBy(
  task: PricedTask,
  line: PayerPriceLine & { customer_share_pct: Prisma.Decimal | null },
): CostBearer | null {
  const bearer = line.cost_bearer ?? task.cost_bearer;
  const shared = !!line.cost_bearer && !!line.customer_share_pct?.gt(0);
  return PAID_BY_THIRD_PARTY.includes(bearer) && !shared ? bearer : null;
}

/** The line as if it had no payer of its own, to tell whether its price may follow a payer at all. */
const followsItsPayer = (line: PayerPriceLine) =>
  followsPayer({ ...line, cost_bearer: null });

/**
 * The order shows the labor rate the invoice will use: an hourly line that a warranty or goodwill payer pays and
 * that nobody has priced or decided on gets that payer's rate.
 */
export async function syncPayerLaborRates(
  tx: Prisma.TransactionClient,
  order: OrderScope,
): Promise<void> {
  const tasks = await tx.workshopTask.findMany({
    where: unpricedPaidLabor(order),
    select: { id: true },
  });
  if (tasks.length === 0) return;
  const billed = await billedLineIds(tx, order.tenantId, order.orderId);
  const loaded = [];
  for (const { id } of tasks) {
    loaded.push({ id, task: await requireTask(tx, { ...order, taskId: id }) });
  }
  // The same rule as invoicing: approved and recall work is paid by the manufacturer from the settings.
  const approved = await approvedLineIds(
    tx,
    order.tenantId,
    order.orderId,
    loaded.map(({ id, task }) => ({ id, line_items: task.line_items })),
  );
  for (const { id, task } of loaded) {
    const scope = { ...order, taskId: id };
    const open = task.line_items.filter(
      (line) =>
        line.type === WorkshopLineItemType.LABOR &&
        !line.priced_at &&
        followsItsPayer(line) &&
        !billed.has(line.id),
    );
    const replaced: PlannedLine[] = [];
    for (const costBearer of PAID_BY_THIRD_PARTY) {
      for (const fromSettings of [false, true]) {
        const lines = open.filter(
          (line) =>
            paidInFullBy(task, line) === costBearer &&
            paidFromSettings(task, line, approved) === fromSettings,
        );
        if (lines.length === 0) continue;
        const target = {
          costBearer,
          payerCustomerId: task.payer_customer_id,
          fromSettings,
        };
        const planned = planLines(
          lines,
          await loadNewPrices(tx, scope, task, target, lines),
        );
        // Imported lines are marked manual without ever being priced: invoicing bills them at this rate too.
        await writeLines(
          tx,
          order.tenantId,
          columnsForChoice(planned, {
            choice: 'NEW',
            recalculateManual: true,
            paidByThirdParty: true,
          }),
        );
        replaced.push(...planned);
      }
    }
    await noteShopRates(tx, scope, replaced);
  }
}

/**
 * Keeps the shop rate a payer's rate replaced, for the way back to the customer without a labor price group
 * (and says so in the order history). A rate that already was a payer's is not a shop rate.
 */
async function noteShopRates(
  tx: Prisma.TransactionClient,
  scope: TaskPriceScope,
  replaced: PlannedLine[],
): Promise<void> {
  const shop = replaced.filter(
    ({ line, next }) =>
      line.price_source !== PriceSource.GROUP_RULE &&
      // A typed rate is kept also when the payer's is the same: the customer's own rate may differ.
      (line.price_source === PriceSource.MANUAL ||
        !line.unit_price.equals(next.unit_price)),
  );
  if (shop.length === 0) return;
  const history: PriceHistory = {
    shop_rates: {
      task_id: scope.taskId,
      lines: shop.map(({ line }) => ({
        id: line.id,
        unit_price: amount(line.unit_price),
        typed: line.price_source === PriceSource.MANUAL,
      })),
    },
  };
  const list = (price: (entry: PlannedLine) => Prisma.Decimal) =>
    shop
      .map(
        (entry) =>
          `${entry.line.item_no || entry.line.description}: ${amount(price(entry))}`,
      )
      .join('; ');
  await tx.auditLog.create({
    data: {
      tenant_id: scope.tenantId,
      entity_type: 'WorkshopOrder',
      entity_id: scope.orderId,
      action: AuditLogAction.UPDATE,
      ...requestActor(),
      source: AUDIT_SOURCE,
      before: { line_prices: list((entry) => entry.line.unit_price) },
      after: {
        ...history,
        line_prices: list((entry) => entry.next.unit_price),
      },
      changed_fields: ['line_prices'],
    },
  });
}

/** Whose price each line of a task holds: its payer in full, else the shop price. Read before bearers change. */
export async function pricingBearers(
  tx: Prisma.TransactionClient,
  scope: TaskPriceScope,
): Promise<Map<string, CostBearer>> {
  const task = await requireTask(tx, scope);
  return new Map(
    task.line_items.map((line) => [
      line.id,
      paidInFullBy(task, line) ?? CostBearer.CUSTOMER,
    ]),
  );
}

/**
 * Server-priced parts whose payer changed get the price of the new one; hand-entered, fixed and package lines
 * stay.
 */
async function repricedParts(
  tx: Prisma.TransactionClient,
  scope: TaskPriceScope,
  task: PricedTask,
  lines: PricedTask['line_items'],
  former: Map<string, CostBearer>,
): Promise<Map<string, Partial<LinePriceState>>> {
  const moved = lines.filter(
    (line) =>
      line.type === WorkshopLineItemType.PART &&
      !!line.price_source &&
      line.price_source !== PriceSource.MANUAL &&
      former.get(line.id) !== (paidInFullBy(task, line) ?? CostBearer.CUSTOMER),
  );
  const writes = new Map<string, Partial<LinePriceState>>();
  for (const costBearer of Object.values(CostBearer)) {
    const group = moved.filter(
      (line) =>
        (paidInFullBy(task, line) ?? CostBearer.CUSTOMER) === costBearer,
    );
    if (group.length === 0) continue;
    const target = {
      costBearer,
      payerCustomerId:
        costBearer === CostBearer.CUSTOMER ? null : task.payer_customer_id,
    };
    const planned = planLines(
      group,
      await loadNewPrices(tx, scope, task, target, group),
    );
    for (const [id, columns] of columnsForChoice(planned, {
      choice: 'NEW',
      paidByThirdParty: false,
    })) {
      writes.set(id, columns);
    }
  }
  return writes;
}

/**
 * A warranty approval or refusal gave lines of one task a new payer: a rate of the former payer does not stay.
 * Shared goodwill lines go back to the shop price and stay unpriced, so invoicing applies the goodwill rate to the
 * goodwill part. Lines now paid in full by a payer get its rate from `syncPayerLaborRates`, called afterwards.
 */
export async function repriceApprovedLines(
  tx: Prisma.TransactionClient,
  scope: TaskPriceScope,
  lineIds: string[],
  former: Map<string, CostBearer>,
  /** Lines whose payer takes over the price they have: nothing reprices them. */
  kept: ReadonlySet<string>,
): Promise<void> {
  const task = await requireTask(tx, scope);
  const affected = task.line_items.filter(
    (line) => lineIds.includes(line.id) && followsItsPayer(line),
  );
  const changed = affected.filter((line) => !kept.has(line.id));
  const lines = changed.filter(
    (line) => line.type === WorkshopLineItemType.LABOR,
  );
  const toShopPrice = lines.filter(
    (line) =>
      !paidInFullBy(task, line) && line.price_source === PriceSource.GROUP_RULE,
  );
  const shopPrices = await loadNewPrices(
    tx,
    scope,
    task,
    { costBearer: CostBearer.CUSTOMER, payerCustomerId: null },
    toShopPrice,
  );
  const writes = columnsForChoice(planLines(toShopPrice, shopPrices), {
    choice: 'NEW',
    paidByThirdParty: false,
  });
  for (const line of lines) {
    const shared = !!line.customer_share_pct?.gt(0);
    // A price decided for the former paying side does not hold for the new one; a typed rate does.
    const otherPayer =
      !!paidInFullBy(task, line) &&
      (line.price_source === PriceSource.GROUP_RULE ||
        (line.price_source !== PriceSource.MANUAL &&
          former.get(line.id) !== paidInFullBy(task, line)));
    if (shared || otherPayer) {
      writes.set(line.id, { ...writes.get(line.id), priced_at: null });
    }
  }
  for (const [id, columns] of await repricedParts(
    tx,
    scope,
    task,
    changed,
    former,
  )) {
    writes.set(id, columns);
  }
  // A decided labor price (`priced_at`): neither the rate sync nor invoicing replaces it.
  for (const line of affected) {
    if (!kept.has(line.id) || line.type !== WorkshopLineItemType.LABOR)
      continue;
    writes.set(line.id, {
      price_source: line.price_source ?? PriceSource.COMMON_PRICE,
      priced_at: new Date(),
    });
  }
  await writeLines(tx, scope.tenantId, writes);
}
