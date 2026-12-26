import { ImportEntityType } from '@prisma/client';
import { LIVE_ORDER_STATUSES } from '../workshop/workshop-intake-query.helpers.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  cell,
  errorRow,
  loadImportMappingRows,
} from './canonical-csv-cell.util.js';
import type { ParsedCsv } from './csv-parse.util.js';
import {
  dryRunImportGroupTooLargeRow,
  oversizedRowNosFromParsedCsv,
} from './import-dry-run-group-limit.js';
import { collectParsedCsvRows } from './import-dry-run-plan-budget.js';
import type { ImportDryRunInput } from './import-type-handler.js';
import type { DryRunRowResult } from './import.types.js';
import {
  planOpenOrderLineRows,
  type LinePlanContext,
} from './open-workshop-order-import.line-plan.js';
import {
  planOpenOrderRow,
  quotesAfterOrders,
  type LiveOrder,
  type OrderPlanContext,
} from './open-workshop-order-import.order-plan.js';
import { loadStoredPayers } from './open-workshop-order-import.inferred-payer.js';
import {
  byExternalId,
  chunked,
  loadEmptyImports,
  loadImportedOrders,
  loadImportedTasks,
  loadMissingOrders,
  loadMissingTasks,
} from './open-workshop-order-import.parents.js';
import { loadPayerContext } from './open-workshop-order-import.payer.js';
import { loadReturnedQuantities } from './open-workshop-order-import.replace.js';
import {
  normalizeOpenOrderLineRow,
  normalizeOpenOrderRow,
  normalizeOpenOrderTaskRow,
  type NormalizedRow,
} from './open-workshop-order-import.rows.js';
import {
  planOpenOrderTaskRow,
  type TaskPlanContext,
} from './open-workshop-order-import.task-plan.js';
import {
  lineMappingKey,
  openOrderFileKind,
  taskMappingKey,
} from './open-workshop-order-import.types.js';

const TYPE = ImportEntityType.OPEN_WORKSHOP_ORDER;

type FileRow = { rowNo: number; record: Record<string, string> };

/** One dry-run slice: its rows, and the lookups every file kind needs. */
class Slice {
  constructor(
    readonly prisma: PrismaService,
    readonly input: ImportDryRunInput,
    readonly rows: FileRow[],
  ) {}

  cell(record: Record<string, string>, field: string): string {
    return cell(record, this.input.mapping, field);
  }

  values(...fields: string[]): string[] {
    return fields.flatMap((field) =>
      this.rows.map(({ record }) => this.cell(record, field)),
    );
  }

  mappings(type: ImportEntityType, externalIds: string[]) {
    return loadImportMappingRows(
      this.prisma,
      this.input,
      type,
      'external_id',
      externalIds,
    );
  }

  /** Own rows imported before, by the external id of the file. */
  async ownIds(toKey: (externalId: string) => string) {
    const prefix = toKey('');
    const mappings = await this.mappings(
      TYPE,
      this.values('external_id').filter(Boolean).map(toKey),
    );
    return new Map(
      mappings.map((row) => [
        row.external_id.slice(prefix.length),
        row.entity_id,
      ]),
    );
  }

  /** Of these ids of tasks and lines, the ones that are not in ACP any more. */
  async deletedIds(ids: Iterable<string>): Promise<Set<string>> {
    const missing = new Set(ids);
    const where = { tenant_id: this.input.tenantId };
    for (const id of chunked([...missing])) {
      const query = {
        where: { ...where, id: { in: id } },
        select: { id: true },
      };
      const found = [
        ...(await this.prisma.workshopTask.findMany(query)),
        ...(await this.prisma.workshopTaskLineItem.findMany(query)),
      ];
      found.forEach((record) => missing.delete(record.id));
    }
    return missing;
  }

  /** Records of one table for mapped external ids, always read inside the tenant. */
  async records<T extends { id: string }>(
    type: ImportEntityType,
    externalIds: string[],
    load: (ids: string[]) => Promise<T[]>,
  ): Promise<Map<string, T>> {
    const mappings = await this.mappings(type, externalIds);
    const records: T[] = [];
    for (const ids of chunked(mappings.map((row) => row.entity_id))) {
      records.push(...(await load(ids)));
    }
    return byExternalId(mappings, records);
  }
}

async function loadLiveOrders(
  slice: Slice,
  siteIds: string[],
  vehicleIds: string[],
): Promise<Map<string, LiveOrder[]>> {
  const live = new Map<string, LiveOrder[]>();
  for (const ids of chunked(vehicleIds)) {
    const orders = await slice.prisma.workshopOrder.findMany({
      where: {
        tenant_id: slice.input.tenantId,
        site_id: { in: siteIds },
        vehicle_id: { in: ids },
        status: { in: LIVE_ORDER_STATUSES },
      },
      select: {
        id: true,
        vehicle_id: true,
        site_id: true,
        order_number: true,
        status: true,
        scheduled_start_at: true,
        scheduled_end_at: true,
      },
      orderBy: [{ scheduled_start_at: 'asc' }, { id: 'asc' }],
    });
    const empty = await loadEmptyImports(
      slice.prisma,
      slice.input.tenantId,
      orders.map((order) => order.id),
    );
    for (const { id, vehicle_id: vehicleId, ...order } of orders) {
      const list = live.get(vehicleId) ?? [];
      list.push({
        id,
        ...order,
        from_file: false,
        empty_import: empty.has(id),
      });
      live.set(vehicleId, list);
    }
  }
  return live;
}

async function loadOrderContext(slice: Slice): Promise<OrderPlanContext> {
  const { prisma, input } = slice;
  const tenant_id = input.tenantId;
  const [orderIds, imported, customers, vehicles, sites] = await Promise.all([
    slice.ownIds((id) => id),
    loadImportedOrders(prisma, input, slice.values('external_id')),
    slice.records(
      ImportEntityType.CUSTOMER,
      slice.values('customer_external_id', 'bill_to_external_id'),
      (ids) =>
        prisma.customer.findMany({ where: { tenant_id, id: { in: ids } } }),
    ),
    slice.records(
      ImportEntityType.VEHICLE,
      slice.values('vehicle_external_id'),
      (ids) =>
        prisma.vehicle.findMany({
          where: { tenant_id, id: { in: ids } },
          select: { id: true, vin: true, mileage: true },
        }),
    ),
    prisma.site.findMany({
      where: {
        tenant_id,
        code: { in: [...new Set(slice.values('site_code'))] },
      },
      select: { id: true, code: true, is_active: true, timezone: true },
    }),
  ]);
  const vehicleIds = [...vehicles.values()].map((vehicle) => vehicle.id);
  return {
    options: input.options,
    orderIds,
    cancelledOrders: new Set(
      [...imported].filter(([, order]) => order.cancelled).map(([id]) => id),
    ),
    customers,
    vehicles,
    sites: new Map(sites.map((site) => [site.code, site])),
    liveOrders: await loadLiveOrders(
      slice,
      sites.map((site) => site.id),
      vehicleIds,
    ),
    storedPayers: await loadStoredPayers(prisma, tenant_id, vehicleIds, [
      ...customers.values(),
    ]),
    seenExternalIds: new Map(),
  };
}

async function loadTaskContext(slice: Slice): Promise<TaskPlanContext> {
  const parents = slice.values('order_external_id');
  const [payer, taskIds, orders] = await Promise.all([
    loadPayerContext(
      slice.prisma,
      slice.input,
      slice.values('payer_customer_external_id'),
    ),
    slice.ownIds(taskMappingKey),
    loadImportedOrders(slice.prisma, slice.input, parents),
  ]);
  return {
    ...payer,
    options: slice.input.options,
    taskIds,
    deletedIds: await slice.deletedIds(taskIds.values()),
    orders,
    missingOrders: await loadMissingOrders(
      slice.prisma,
      slice.input,
      parents.filter((id) => !orders.has(id)),
    ),
    seenExternalIds: new Map(),
    seenTaskNos: new Set(),
  };
}

async function loadLineContext(slice: Slice): Promise<LinePlanContext> {
  const { prisma, input } = slice;
  const tenant_id = input.tenantId;
  const parents = slice.values('task_external_id');
  const [payer, lineIds, tasks, operations, parts] = await Promise.all([
    loadPayerContext(
      slice.prisma,
      slice.input,
      slice.values('payer_customer_external_id'),
    ),
    slice.ownIds(lineMappingKey),
    loadImportedTasks(prisma, input, parents),
    slice.records(
      ImportEntityType.LABOR_OPERATION,
      slice.values('labor_operation_external_id'),
      (ids) =>
        prisma.laborOperation.findMany({
          where: { tenant_id, id: { in: ids } },
          select: { id: true },
        }),
    ),
    slice.records(
      ImportEntityType.PART,
      slice.values('part_external_id'),
      (ids) =>
        prisma.catalogItem.findMany({
          where: { tenant_id, id: { in: ids } },
          select: { id: true, unit: true },
        }),
    ),
  ]);
  const missing = await loadMissingTasks(
    prisma,
    input,
    parents.filter((id) => !tasks.has(id)),
  );
  const ordersOfMissing = await loadImportedOrders(prisma, input, [
    ...missing.orderExternalIds.values(),
  ]);
  return {
    ...payer,
    options: input.options,
    lineIds,
    deletedIds: await slice.deletedIds(lineIds.values()),
    tasks,
    missingTasks: missing.states,
    orderIds: new Map([
      ...[...tasks].map(([id, task]) => [id, task.order.id] as const),
      ...[...missing.orderExternalIds].flatMap(([id, orderExternalId]) => {
        const order = ordersOfMissing.get(orderExternalId);
        return order ? [[id, order.id] as const] : [];
      }),
    ]),
    laborOperationIds: new Map(
      [...operations].map(([externalId, { id }]) => [externalId, id]),
    ),
    parts,
    returned: await loadReturnedQuantities(
      prisma,
      input,
      slice.values('external_id'),
    ),
  };
}

type ReadRow<T> = { rowNo: number } & T;

/** Reads every row; a malformed one is refused with its issues but still says what it is, for the files after it. */
function readRows<T>(
  slice: Slice,
  kind: 'ORDER' | 'TASK',
  normalize: (record: Record<string, string>) => NormalizedRow<T>,
): { rows: ReadRow<{ row: T }>[]; refused: DryRunRowResult[] } {
  const rows: ReadRow<{ row: T }>[] = [];
  const refused: DryRunRowResult[] = [];
  for (const { rowNo, record } of slice.rows) {
    const { row, issues } = normalize(record);
    if (row) {
      rows.push({ rowNo, row });
      continue;
    }
    const externalId = slice.cell(record, 'external_id') || null;
    refused.push({
      ...errorRow(rowNo, externalId, issues),
      normalized: {
        row_kind: kind,
        external_id: externalId,
        ...(kind === 'TASK'
          ? { order_external_id: slice.cell(record, 'order_external_id') }
          : {}),
      },
    });
  }
  return { rows, refused };
}

const inFileOrder = (rows: DryRunRowResult[]) =>
  rows.sort((a, b) => a.row_no - b.row_no);

async function planOrders(slice: Slice): Promise<DryRunRowResult[]> {
  const ctx = await loadOrderContext(slice);
  const { mapping, options } = slice.input;
  const { rows, refused } = readRows(slice, 'ORDER', (record) =>
    normalizeOpenOrderRow(record, mapping, options.cutover_date),
  );
  const numbers = new Map(rows.map(({ rowNo, row }) => [row, rowNo]));
  const planned = quotesAfterOrders(rows.map(({ row }) => row)).map((row) =>
    planOpenOrderRow(numbers.get(row) ?? 0, row, ctx),
  );
  return inFileOrder([...refused, ...planned]);
}

async function planTasks(slice: Slice): Promise<DryRunRowResult[]> {
  const ctx = await loadTaskContext(slice);
  const { rows, refused } = readRows(slice, 'TASK', (record) =>
    normalizeOpenOrderTaskRow(record, slice.input.mapping),
  );
  return inFileOrder([
    ...refused,
    ...rows.map(({ rowNo, row }) => planOpenOrderTaskRow(rowNo, row, ctx)),
  ]);
}

async function planLines(slice: Slice): Promise<DryRunRowResult[]> {
  const ctx = await loadLineContext(slice);
  return planOpenOrderLineRows(
    slice.rows.map(({ rowNo, record }) => ({
      rowNo,
      externalId: slice.cell(record, 'external_id') || null,
      taskExternalId: slice.cell(record, 'task_external_id'),
      normalized: normalizeOpenOrderLineRow(record, slice.input.mapping),
    })),
    ctx,
  );
}

/** Plans open_orders.csv, open_order_tasks.csv or open_order_lines.csv against the tenant. */
export async function planOpenWorkshopOrderDryRun(
  prisma: PrismaService,
  input: ImportDryRunInput,
  parsed: ParsedCsv,
): Promise<DryRunRowResult[]> {
  const slice = new Slice(
    prisma,
    input,
    collectParsedCsvRows(parsed, input.planBudget),
  );
  const kind = openOrderFileKind(input.mapping);
  if (kind === 'LINE') return planLines(slice);
  const oversized = oversizedRowNosFromParsedCsv(
    parsed,
    input.mapping,
    TYPE,
    input.planBudget,
  );
  const planned = await (kind === 'TASK'
    ? planTasks(slice)
    : planOrders(slice));
  return planned.map((row) =>
    oversized.has(row.row_no)
      ? dryRunImportGroupTooLargeRow(row.row_no, row.external_id)
      : row,
  );
}
