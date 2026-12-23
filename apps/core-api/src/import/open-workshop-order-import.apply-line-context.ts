import type { Prisma } from '@prisma/client';
import {
  loadTenantAwMinutes,
  resolveAwMinutes,
} from '../labor/labor-aw-hours.js';
import { ApplyRowStaleError } from './import-apply.errors.js';
import { loadImportedTasks } from './open-workshop-order-import.parents.js';
import {
  loadPayerContext,
  type PayerContext,
} from './open-workshop-order-import.payer.js';
import type { OpenOrderApplyContext } from './open-workshop-order-import.record.js';
import type {
  ImportedTask,
  OpenOrderLinePayload,
} from './open-workshop-order-import.types.js';

type StoredTask = {
  id: string;
  mechanic_notes: string | null;
  createdAt: Date;
};

export type TargetTask = ImportedTask & StoredTask;

/** Everything the lines of one order need, read once for all of them. */
export type OrderLineContext = {
  order: { id: string; site_id: string };
  /** Tasks of the order by external id. */
  tasks: Map<string, TargetTask>;
  payers: PayerContext;
  operations: Map<
    string,
    { id: string; code: string; internal_cost: Prisma.Decimal | null }
  >;
  parts: Map<string, { id: string; sku: string }>;
  /** Minutes per work unit of the vehicle's make. */
  awMinutes: number;
};

const present = (values: Array<string | null>): string[] => [
  ...new Set(values.filter((value): value is string => Boolean(value))),
];

const byId = <T extends { id: string }>(records: T[]) =>
  new Map(records.map((record) => [record.id, record]));

/** The tasks as they are now; one that belongs to another order by now is left out. */
async function loadTargetTasks(
  tx: Prisma.TransactionClient,
  { tenantId, job }: OpenOrderApplyContext,
  orderId: string,
  lines: OpenOrderLinePayload[],
): Promise<Map<string, TargetTask>> {
  const imported = await loadImportedTasks(
    tx,
    { tenantId, sourceSystem: job.source_system },
    present(lines.map((line) => line.task_external_id)),
  );
  const stored = byId(
    await tx.workshopTask.findMany({
      where: { tenant_id: tenantId, workshop_order_id: orderId },
      select: { id: true, mechanic_notes: true, createdAt: true },
    }),
  );
  return new Map(
    [...imported].flatMap(([externalId, task]) => {
      const target = stored.get(task.id);
      return target ? [[externalId, { ...task, ...target }] as const] : [];
    }),
  );
}

export async function loadOrderLineContext(
  tx: Prisma.TransactionClient,
  ctx: OpenOrderApplyContext,
  orderId: string,
  lines: OpenOrderLinePayload[],
): Promise<OrderLineContext> {
  const { tenantId, job } = ctx;
  // site-scope-exempt: a tenant admin's import file may hold orders of every site (AUT-631)
  const order = await tx.workshopOrder.findFirst({
    where: { tenant_id: tenantId, id: orderId },
    select: { id: true, site_id: true, vehicle_id: true },
  });
  if (!order?.site_id) throw new ApplyRowStaleError();
  return {
    order: { id: order.id, site_id: order.site_id },
    tasks: await loadTargetTasks(tx, ctx, orderId, lines),
    payers: await loadPayerContext(
      tx,
      { tenantId, sourceSystem: job.source_system },
      present(
        lines.flatMap((line) =>
          line.payers.map((payer) => payer.payer_customer_external_id),
        ),
      ),
    ),
    operations: byId(
      await tx.laborOperation.findMany({
        where: {
          tenant_id: tenantId,
          id: { in: present(lines.map((line) => line.labor_operation_id)) },
        },
        select: { id: true, code: true, internal_cost: true },
      }),
    ),
    parts: byId(
      await tx.catalogItem.findMany({
        where: {
          tenant_id: tenantId,
          id: { in: present(lines.map((line) => line.catalog_item_id)) },
        },
        select: { id: true, sku: true },
      }),
    ),
    awMinutes: await resolveAwMinutes(
      tx,
      tenantId,
      order.vehicle_id,
      await loadTenantAwMinutes(tx, tenantId),
    ),
  };
}
