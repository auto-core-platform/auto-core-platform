import {
  ImportEntityType,
  ImportRowAction,
  Prisma,
  WorkshopOrderStatus,
} from '@prisma/client';
import { sortedBillableLinesOfTask } from '../invoices/invoice-creation.helpers.js';
import { effectiveLineCostBearer } from '../invoices/invoice-split.helpers.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type {
  ImportOpenOrderCheck,
  ImportOpenOrderDifference,
  ImportOpenOrderReason,
  ImportRowIssue,
} from './import.types.js';
import {
  billedNet,
  sumNet,
  type BillableLine,
} from './open-workshop-order-import.billing.js';
import {
  chunked,
  loadImportedTasks,
  OPEN_ORDER_STATUSES,
} from './open-workshop-order-import.parents.js';
import {
  loadConfiguredPayers,
  payerLaborRate,
  type PayerContext,
} from './open-workshop-order-import.payer.js';
import {
  OPEN_ORDER_ISSUES,
  usesReservedKeyPrefix,
  type OpenOrderLinePayload,
} from './open-workshop-order-import.types.js';
import {
  customerRateSelect,
  runningWarrantyWhere,
} from '../invoices/payer/third-party-payer.js';

const TYPE = ImportEntityType.OPEN_WORKSHOP_ORDER;
const ROW_PAGE = 1_000;
const MAX_LISTED = 200;

type Scope = { tenantId: string; jobId: string; sourceSystem: string };

/** Built per read: the running warranties and the price rates are those of today. */
function orderSelect() {
  return {
    id: true,
    order_number: true,
    vehicle: {
      select: {
        make_brand_id: true,
        parties: {
          where: runningWarrantyWhere(),
          select: {
            customer_id: true,
            customer: { select: customerRateSelect() },
          },
        },
      },
    },
    site: { select: { legal_entity_id: true } },
    tasks: {
      select: {
        cost_bearer: true,
        line_items: {
          select: {
            id: true,
            description: true,
            type: true,
            quantity: true,
            unit_price: true,
            cost_bearer: true,
            customer_share_pct: true,
            package_group_id: true,
            part_execution_status: true,
            createdAt: true,
          },
        },
      },
    },
  } satisfies Prisma.WorkshopOrderSelect;
}

type StoredOrder = Prisma.WorkshopOrderGetPayload<{
  select: ReturnType<typeof orderSelect>;
}>;

/** One order while its lines are added up. */
class OrderSum {
  net = new Prisma.Decimal(0);
  lineCount = 0;
  /** Lines the order has in ACP; the ones this job will add are not among them. */
  readonly storedLineIds: string[];

  constructor(
    readonly order: StoredOrder,
    private readonly payers: Pick<PayerContext, 'configuredPayers'>,
  ) {
    this.storedLineIds = order.tasks.flatMap((task) =>
      task.line_items.map((line) => line.id),
    );
    for (const task of order.tasks) {
      for (const line of sortedBillableLinesOfTask(task)) {
        this.add(line, effectiveLineCostBearer(task, line));
      }
    }
  }

  add(line: BillableLine, bearer: Parameters<typeof payerLaborRate>[0]): void {
    const rate = payerLaborRate(
      bearer,
      {
        vehicle_brand_id: this.order.vehicle.make_brand_id,
        legal_entity_id: this.order.site?.legal_entity_id ?? null,
        warranty_providers: this.order.vehicle.parties,
      },
      this.payers,
    );
    this.net = this.net.plus(sumNet(billedNet(line, bearer, rate)));
    this.lineCount += 1;
  }
}

/**
 * Orders of this source that are still open, with the job that created them. An order without lines stays on the list
 * after somebody moved it on in ACP: it was never invoiced as the old system announced it. A cancelled one is settled.
 */
async function loadOpenOrders(prisma: PrismaService, scope: Scope) {
  const mappings = (
    await prisma.externalIdMapping.findMany({
      where: {
        tenant_id: scope.tenantId,
        entity_type: TYPE,
        source_system: scope.sourceSystem,
      },
      select: {
        external_id: true,
        entity_id: true,
        first_seen_import_job_id: true,
      },
      orderBy: { external_id: 'asc' },
    })
  ).filter((mapping) => !usesReservedKeyPrefix(mapping.external_id));
  const payers = {
    configuredPayers: await loadConfiguredPayers(prisma, scope.tenantId),
  };
  const sums = new Map<string, OrderSum>();
  for (const ids of chunked(mappings.map((mapping) => mapping.entity_id))) {
    // site-scope-exempt: a tenant admin's import file may hold orders of every site (AUT-631)
    const orders = await prisma.workshopOrder.findMany({
      where: {
        tenant_id: scope.tenantId,
        id: { in: ids },
        OR: [
          { status: { in: [...OPEN_ORDER_STATUSES] }, invoices: { none: {} } },
          {
            status: { not: WorkshopOrderStatus.CANCELLED },
            tasks: { none: { line_items: { some: {} } } },
          },
        ],
      },
      select: orderSelect(),
    });
    for (const order of orders) sums.set(order.id, new OrderSum(order, payers));
  }
  return { mappings, sums };
}

/** `expected_net_total` of the header rows the orders were created from. */
async function loadExpectedTotals(
  prisma: PrismaService,
  tenantId: string,
  mappings: Array<{ entity_id: string; first_seen_import_job_id: string }>,
): Promise<Map<string, string>> {
  const jobIds = [
    ...new Set(mappings.map((row) => row.first_seen_import_job_id)),
  ];
  const expected = new Map<string, string>();
  for (const ids of chunked(mappings.map((row) => row.entity_id))) {
    const rows = await prisma.importJobRow.findMany({
      where: {
        tenant_id: tenantId,
        import_job_id: { in: jobIds },
        entity_id: { in: ids },
      },
      select: { entity_id: true, normalized_json: true },
    });
    for (const row of rows) {
      const total = (
        row.normalized_json as { expected_net_total?: unknown } | null
      )?.expected_net_total;
      if (row.entity_id && typeof total === 'string') {
        expected.set(row.entity_id, total);
      }
    }
  }
  return expected;
}

type JobRow = {
  action: ImportRowAction;
  line: OpenOrderLinePayload;
  warnings: ImportRowIssue[];
};

const JOB_ROW_SELECT = {
  action: true,
  normalized_json: true,
  warnings_json: true,
} satisfies Prisma.ImportJobRowSelect;

const toJobRow = (
  row: Prisma.ImportJobRowGetPayload<{ select: typeof JOB_ROW_SELECT }>,
): JobRow => ({
  action: row.action,
  line: (row.normalized_json ?? {}) as unknown as OpenOrderLinePayload,
  warnings: (row.warnings_json ?? []) as unknown as ImportRowIssue[],
});

/** The rows of this job in pages, because a lines file can be long. */
async function* readJobRows(
  prisma: PrismaService,
  scope: Scope,
): AsyncGenerator<JobRow[]> {
  for (let after = 0; ;) {
    const rows = await prisma.importJobRow.findMany({
      where: {
        tenant_id: scope.tenantId,
        import_job_id: scope.jobId,
        row_no: { gt: after },
      },
      select: { ...JOB_ROW_SELECT, row_no: true },
      orderBy: { row_no: 'asc' },
      take: ROW_PAGE,
    });
    if (rows.length === 0) return;
    after = rows[rows.length - 1].row_no;
    yield rows.map(toJobRow);
  }
}

/** Adds the lines this job will create. */
async function addPlannedLines(
  prisma: PrismaService,
  scope: Scope,
  rows: JobRow[],
  sums: Map<string, OrderSum>,
): Promise<void> {
  const lines = rows
    .filter(({ action }) => action === ImportRowAction.CREATE)
    .map(({ line }) => line)
    .filter((line) => line.line_kind !== 'TEXT');
  const tasks = await loadImportedTasks(
    prisma,
    scope,
    lines.map((line) => line.task_external_id),
  );
  for (const line of lines) {
    const task = tasks.get(line.task_external_id);
    if (!task) continue;
    sums
      .get(task.order.id)
      ?.add(
        { ...line, type: line.line_kind },
        line.cost_bearer ?? task.cost_bearer,
      );
  }
}

/** What the rows of this job say about one order. */
type FileNotes = { refused: boolean; rounding: Prisma.Decimal };

function noteOf(notes: Map<string, FileNotes>, orderId: string): FileNotes {
  const note = notes.get(orderId) ?? {
    refused: false,
    rounding: new Prisma.Decimal(0),
  };
  notes.set(orderId, note);
  return note;
}

function noteRow(notes: Map<string, FileNotes>, row: JobRow): void {
  if (!row.line.order_id) return;
  const note = noteOf(notes, row.line.order_id);
  if (row.action === ImportRowAction.ERROR) note.refused = true;
  for (const { code, params } of row.warnings) {
    if (code === OPEN_ORDER_ISSUES.LINE_ROUNDING && params) {
      note.rounding = note.rounding.plus(params.difference);
    }
  }
}

/**
 * Adds what earlier files said: the rounding of lines ACP has already, and that a row was refused of an order that still
 * has no line. Repeated rows of this file are only skipped and do not say it again.
 */
async function addEarlierNotes(
  prisma: PrismaService,
  scope: Scope,
  sums: OrderSum[],
  notes: Map<string, FileNotes>,
): Promise<void> {
  const earlier: Prisma.ImportJobRowWhereInput = {
    tenant_id: scope.tenantId,
    import_job_id: { not: scope.jobId },
    import_job: { entity_type: TYPE, source_system: scope.sourceSystem },
  };
  const wheres: Prisma.ImportJobRowWhereInput[] = [
    ...chunked(sums.flatMap((sum) => sum.storedLineIds)).map((ids) => ({
      ...earlier,
      action: ImportRowAction.CREATE,
      entity_id: { in: ids },
    })),
    ...chunked(
      sums.filter((sum) => sum.lineCount === 0).map((sum) => sum.order.id),
    ).map((ids) => ({
      ...earlier,
      action: ImportRowAction.ERROR,
      OR: ids.map((id) => ({
        normalized_json: { path: ['order_id'], equals: id },
      })),
    })),
  ];
  for (const where of wheres) {
    const rows = await prisma.importJobRow.findMany({
      where,
      select: JOB_ROW_SELECT,
    });
    rows.forEach((row) => noteRow(notes, toJobRow(row)));
  }
}

function reasonOf(
  sum: OrderSum,
  expected: string | null,
  notes: FileNotes | undefined,
): ImportOpenOrderReason | null {
  if (notes?.refused) return 'LINE_REFUSED';
  if (!notes) return sum.lineCount === 0 ? 'NO_LINES' : null;
  const rounded =
    expected !== null &&
    !notes.rounding.isZero() &&
    sum.net.minus(expected).equals(notes.rounding);
  return rounded ? 'ROUNDING' : null;
}

/** Nothing to look at: the amounts match and lines are there, or there is no amount at all and nothing was refused. */
function isSettled(
  sum: OrderSum,
  expected: string | null,
  notes?: FileNotes,
): boolean {
  if (expected === null) return sum.lineCount > 0;
  if (!sum.net.equals(expected)) return false;
  return !(notes?.refused && sum.net.isZero());
}

/**
 * Compares every imported order that is still open with the total its header announced. An order whose tasks or lines
 * are missing in the files has no row that could carry a warning, so the check belongs to the job.
 */
export async function checkOpenOrders(
  prisma: PrismaService,
  scope: Scope,
  /** Before apply the lines of the job are not in the orders yet. */
  { plannedLines }: { plannedLines: boolean },
): Promise<ImportOpenOrderCheck> {
  const { mappings, sums } = await loadOpenOrders(prisma, scope);
  const notes = new Map<string, FileNotes>();
  for await (const rows of readJobRows(prisma, scope)) {
    rows.forEach((row) => noteRow(notes, row));
    if (plannedLines) await addPlannedLines(prisma, scope, rows, sums);
  }
  const open = mappings.filter((mapping) => sums.has(mapping.entity_id));
  const expected = await loadExpectedTotals(prisma, scope.tenantId, open);
  // Only for orders the check may list, so a job without differences reads nothing more.
  await addEarlierNotes(
    prisma,
    scope,
    open.flatMap(({ entity_id: id }) => {
      const sum = sums.get(id);
      const matches =
        sum && sum.lineCount > 0 && isSettled(sum, expected.get(id) ?? null);
      return sum && !matches ? [sum] : [];
    }),
    notes,
  );
  const orders = open.flatMap((mapping): ImportOpenOrderDifference[] => {
    const sum = sums.get(mapping.entity_id);
    if (!sum) return [];
    const total = expected.get(mapping.entity_id) ?? null;
    const note = notes.get(mapping.entity_id);
    if (isSettled(sum, total, note)) return [];
    return [
      {
        external_id: mapping.external_id,
        order_number: sum.order.order_number,
        expected_net: total,
        planned_net: sum.net.toFixed(2),
        task_count: sum.order.tasks.length,
        line_count: sum.lineCount,
        reason: reasonOf(sum, total, note),
      },
    ];
  });
  orders.sort((a, b) => Number(a.line_count > 0) - Number(b.line_count > 0));
  return {
    checked: open.length,
    differing: orders.length,
    orders: orders.slice(0, MAX_LISTED),
  };
}
