import {
  ImportEntityType,
  ImportRowAction,
  WorkshopOrderStatus,
  type Prisma,
} from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';
import { loadImportMappingRows } from './canonical-csv-cell.util.js';
import type { ImportDryRunInput } from './import-type-handler.js';
import {
  taskMappingKey,
  type ImportedOrder,
  type ImportedTask,
} from './open-workshop-order-import.types.js';
import {
  customerRateSelect,
  runningWarrantyWhere,
} from '../invoices/payer/third-party-payer.js';
import { orderPayerOf } from '../invoices/payer/order-payer.js';

/** Reads run in the preview and again in the apply transaction. */
type ParentClient = Pick<
  Prisma.TransactionClient,
  'externalIdMapping' | 'workshopOrder' | 'workshopTask'
>;
type SourceScope = Pick<ImportDryRunInput, 'tenantId' | 'sourceSystem'>;

const TYPE = ImportEntityType.OPEN_WORKSHOP_ORDER;
const KEY_CHUNK = 1_000;
/** Jobs searched for orders left out before; a migration uploads the three files a few times at most. */
const RECENT_JOBS = 50;
/** Not started, so the import may still add to the order. */
export const OPEN_ORDER_STATUSES: readonly WorkshopOrderStatus[] = [
  WorkshopOrderStatus.SCHEDULED,
  WorkshopOrderStatus.INTAKE,
];

/** Built per read: the running warranties and the price rates are those of today. */
function orderSelect() {
  return {
    id: true,
    status: true,
    customer_id: true,
    bill_to_customer_id: true,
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
    site: {
      select: {
        legal_entity_id: true,
        legal_entity: { select: { country_iso: true } },
      },
    },
    _count: { select: { invoices: true } },
  } satisfies Prisma.WorkshopOrderSelect;
}

type StoredOrder = Prisma.WorkshopOrderGetPayload<{
  select: ReturnType<typeof orderSelect>;
}>;

export function chunked<T>(values: T[]): T[][] {
  const unique = [...new Set(values)];
  return Array.from(
    { length: Math.ceil(unique.length / KEY_CHUNK) },
    (_, index) => unique.slice(index * KEY_CHUNK, (index + 1) * KEY_CHUNK),
  );
}

function toImportedOrder(order: StoredOrder): ImportedOrder {
  return {
    id: order.id,
    // A billed order can be reopened (AUT-4049) and set back to intake; it has begun all the same.
    open:
      OPEN_ORDER_STATUSES.includes(order.status) && order._count.invoices === 0,
    cancelled: order.status === WorkshopOrderStatus.CANCELLED,
    payer_id: orderPayerOf(order).customerId,
    vehicle_brand_id: order.vehicle.make_brand_id,
    legal_entity_id: order.site?.legal_entity_id ?? null,
    warranty_providers: order.vehicle.parties,
    tax_country: order.site?.legal_entity?.country_iso ?? null,
  };
}

/** Joins `external id -> ACP id` mappings with the loaded records; an id without a record is left out. */
export function byExternalId<T extends { id: string }>(
  mappings: Array<{ external_id: string; entity_id: string }>,
  records: T[],
  toExternalId: (key: string) => string = (key) => key,
): Map<string, T> {
  const byId = new Map(records.map((record) => [record.id, record]));
  return new Map(
    mappings.flatMap(({ external_id, entity_id }) => {
      const record = byId.get(entity_id);
      return record ? [[toExternalId(external_id), record] as const] : [];
    }),
  );
}

export async function loadImportedOrders(
  prisma: ParentClient,
  input: SourceScope,
  externalIds: string[],
): Promise<Map<string, ImportedOrder>> {
  const mappings = await loadImportMappingRows(
    prisma,
    input,
    TYPE,
    'external_id',
    externalIds,
  );
  const orders: StoredOrder[] = [];
  for (const ids of chunked(mappings.map((row) => row.entity_id))) {
    orders.push(
      // site-scope-exempt: a tenant admin's import file may hold orders of every site (AUT-631)
      ...(await prisma.workshopOrder.findMany({
        where: { tenant_id: input.tenantId, id: { in: ids } },
        select: orderSelect(),
      })),
    );
  }
  return byExternalId(mappings, orders.map(toImportedOrder));
}

/** Of these orders, the imported ones that have no line yet. */
export async function loadEmptyImports(
  prisma: ParentClient,
  tenantId: string,
  orderIds: string[],
): Promise<Set<string>> {
  // site-scope-exempt: the caller read these orders within their site (AUT-631)
  const orders = await prisma.workshopOrder.findMany({
    where: {
      tenant_id: tenantId,
      id: { in: orderIds },
      tasks: { none: { line_items: { some: {} } } },
    },
    select: { id: true },
  });
  const mappings = await prisma.externalIdMapping.findMany({
    where: {
      tenant_id: tenantId,
      entity_type: TYPE,
      entity_id: { in: orders.map((order) => order.id) },
    },
    select: { entity_id: true },
  });
  return new Set(mappings.map((mapping) => mapping.entity_id));
}

export async function loadImportedTasks(
  prisma: ParentClient,
  input: SourceScope,
  externalIds: string[],
): Promise<Map<string, ImportedTask>> {
  const mappings = await loadImportMappingRows(
    prisma,
    input,
    TYPE,
    'external_id',
    externalIds.filter(Boolean).map(taskMappingKey),
  );
  const tasks: ImportedTask[] = [];
  for (const ids of chunked(mappings.map((row) => row.entity_id))) {
    const stored = await prisma.workshopTask.findMany({
      where: { tenant_id: input.tenantId, id: { in: ids } },
      select: {
        id: true,
        cost_bearer: true,
        workshop_order: { select: orderSelect() },
      },
    });
    tasks.push(
      ...stored.map(({ id, cost_bearer, workshop_order: order }) => ({
        id,
        cost_bearer,
        order: toImportedOrder(order),
      })),
    );
  }
  return byExternalId(mappings, tasks, (key) =>
    key.slice(taskMappingKey('').length),
  );
}

/** What the last upload that names an order or task did with it, when it is not in ACP. */
export type ParentState = 'EXCLUDED' | 'REFUSED';

type StoredParent = { state: ParentState | null; orderExternalId: string };
type PlannedParent = {
  row_kind?: string;
  excluded?: boolean;
  order_external_id?: string;
} | null;

/** They have no ACP record, so the stored rows of the earlier jobs are the only place that knows them. */
async function loadStoredParents(
  prisma: PrismaService,
  input: SourceScope,
  rowKind: 'ORDER' | 'TASK',
  externalIds: string[],
): Promise<Map<string, StoredParent>> {
  const parents = new Map<string, StoredParent>();
  const keys = externalIds.filter((id) => id !== '' && !id.includes('\0'));
  if (keys.length === 0) return parents;
  const jobs = await prisma.importJob.findMany({
    where: {
      tenant_id: input.tenantId,
      entity_type: TYPE,
      source_system: input.sourceSystem,
    },
    select: { id: true },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: RECENT_JOBS,
  });
  const jobAge = new Map(jobs.map((job, index) => [job.id, index]));
  for (const ids of chunked(keys)) {
    const rows = await prisma.importJobRow.findMany({
      where: {
        tenant_id: input.tenantId,
        import_job_id: { in: jobs.map((job) => job.id) },
        external_id: { in: ids },
      },
      select: {
        import_job_id: true,
        external_id: true,
        action: true,
        normalized_json: true,
      },
    });
    rows.sort(
      (a, b) =>
        (jobAge.get(b.import_job_id) ?? 0) - (jobAge.get(a.import_job_id) ?? 0),
    );
    for (const row of rows) {
      const planned = row.normalized_json as PlannedParent;
      if (planned?.row_kind !== rowKind || !row.external_id) continue;
      parents.set(row.external_id, {
        state: storedState(row.action, planned),
        orderExternalId: planned.order_external_id ?? '',
      });
    }
  }
  return parents;
}

function storedState(
  action: ImportRowAction,
  planned: NonNullable<PlannedParent>,
): ParentState | null {
  if (planned.excluded === true) return 'EXCLUDED';
  return action === ImportRowAction.ERROR ? 'REFUSED' : null;
}

const knownStates = (parents: Map<string, StoredParent>) =>
  new Map(
    [...parents].flatMap(([id, { state }]) => (state ? [[id, state]] : [])),
  );

/** Orders an earlier file left out or refused. */
export async function loadMissingOrders(
  prisma: PrismaService,
  input: SourceScope,
  externalIds: string[],
): Promise<Map<string, ParentState>> {
  return knownStates(
    await loadStoredParents(prisma, input, 'ORDER', externalIds),
  );
}

/**
 * Tasks an earlier file left out or refused, and the order each belongs to. A task left out with its order counts
 * only as long as the order is still left out: after a corrected order file the task has to be imported.
 */
export async function loadMissingTasks(
  prisma: PrismaService,
  input: SourceScope,
  externalIds: string[],
): Promise<{
  states: Map<string, ParentState>;
  orderExternalIds: Map<string, string>;
}> {
  const tasks = await loadStoredParents(prisma, input, 'TASK', externalIds);
  const orderExternalIds = new Map(
    [...tasks].map(([id, task]) => [id, task.orderExternalId]),
  );
  const orders = await loadMissingOrders(prisma, input, [
    ...orderExternalIds.values(),
  ]);
  const states = knownStates(tasks);
  for (const [id, state] of states) {
    const order = orders.get(orderExternalIds.get(id) ?? '');
    if (state === 'EXCLUDED' && order !== 'EXCLUDED') states.delete(id);
  }
  return { states, orderExternalIds };
}
