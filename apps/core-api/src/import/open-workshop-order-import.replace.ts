import {
  AuditLogAction,
  ImportEntityType,
  ImportRowAction,
  Prisma,
  TransactionType,
  WorkshopOrderStatus,
} from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';
import { ApplyRowStaleError } from './import-apply.errors.js';
import type { ImportDryRunInput } from './import-type-handler.js';
import { chunked } from './open-workshop-order-import.parents.js';
import type { OpenOrderApplyContext } from './open-workshop-order-import.record.js';
import {
  lineMappingKey,
  REPLACED_PREFIX,
  replacedLineKey,
  replacedLineOf,
  type OpenOrderPayload,
} from './open-workshop-order-import.types.js';

const TYPE = ImportEntityType.OPEN_WORKSHOP_ORDER;

/**
 * Tasks and lines the import created for this order, also those deleted in ACP since: only the import rows still know
 * that they belonged to it.
 */
async function loadCreatedIds(
  tx: Prisma.TransactionClient,
  { tenantId, job }: OpenOrderApplyContext,
  orderExternalId: string,
  orderId: string,
): Promise<string[]> {
  const rows = await tx.importJobRow.findMany({
    where: {
      tenant_id: tenantId,
      import_job: { entity_type: TYPE, source_system: job.source_system },
      action: ImportRowAction.CREATE,
      entity_id: { not: null },
      OR: [
        { normalized_json: { path: ['order_id'], equals: orderId } },
        {
          normalized_json: {
            path: ['order_external_id'],
            equals: orderExternalId,
          },
        },
      ],
    },
    select: { entity_id: true },
  });
  return rows.flatMap((row) => row.entity_id ?? []);
}

/**
 * Takes the old numbers off an order that was cancelled in ACP, so that the new order, its tasks and its lines get
 * them. The cancelled order itself does not change. Its lines stay known under another key, because a part that was
 * returned to stock must not count as issued a second time.
 */
export async function releaseCancelledOrder(
  tx: Prisma.TransactionClient,
  ctx: OpenOrderApplyContext,
  payload: OpenOrderPayload,
  orderId: string,
): Promise<void> {
  const { tenantId, job } = ctx;
  // site-scope-exempt: a tenant admin's import file may hold orders of every site (AUT-631)
  const order = await tx.workshopOrder.findFirst({
    where: {
      tenant_id: tenantId,
      id: orderId,
      status: WorkshopOrderStatus.CANCELLED,
    },
    select: {
      id: true,
      tasks: { select: { id: true, line_items: { select: { id: true } } } },
    },
  });
  if (!order) throw new ApplyRowStaleError();
  const ids = [
    order.id,
    ...order.tasks.flatMap((task) => [
      task.id,
      ...task.line_items.map((line) => line.id),
    ]),
    ...(await loadCreatedIds(tx, ctx, payload.external_id, order.id)),
  ];
  const mappings = await tx.externalIdMapping.findMany({
    where: {
      tenant_id: tenantId,
      entity_type: TYPE,
      source_system: job.source_system,
      entity_id: { in: [...new Set(ids)] },
      NOT: { external_id: { startsWith: REPLACED_PREFIX } },
    },
  });
  await tx.externalIdMapping.deleteMany({
    where: { tenant_id: tenantId, id: { in: mappings.map(({ id }) => id) } },
  });
  await tx.externalIdMapping.createMany({
    data: mappings
      .filter(({ external_id }) => external_id.startsWith(lineMappingKey('')))
      .map((mapping) => ({
        ...mapping,
        external_id: replacedLineKey(order.id, mapping.external_id),
      })),
  });
  await ctx.audit.writeEntityAudit(
    tx,
    tenantId,
    ctx.actorUserId,
    job.id,
    'WorkshopOrder',
    order.id,
    AuditLogAction.UPDATE,
    { original_order_no: payload.original_order_no },
    { original_order_no: null, mappings_moved: mappings.length },
  );
}

/** Lines of replaced orders by ACP id, with their external id. */
async function loadReplacedLines(
  prisma: PrismaService,
  input: ImportDryRunInput,
  externalIds: Set<string>,
): Promise<Map<string, string>> {
  const mappings = await prisma.externalIdMapping.findMany({
    where: {
      tenant_id: input.tenantId,
      entity_type: TYPE,
      source_system: input.sourceSystem,
      external_id: { startsWith: REPLACED_PREFIX },
    },
    select: { external_id: true, entity_id: true },
  });
  return new Map(
    mappings.flatMap((mapping) => {
      const externalId = replacedLineOf(mapping.external_id);
      return externalIds.has(externalId)
        ? [[mapping.entity_id, externalId] as const]
        : [];
    }),
  );
}

/**
 * What came back to stock from the lines of cancelled orders that this file imports again, per line. The return is
 * booked, so counting it as issued before the cutover again would allow a second return of the same part. What ACP
 * issued from it afterwards is not in stock any more and does not count.
 */
export async function loadReturnedQuantities(
  prisma: PrismaService,
  input: ImportDryRunInput,
  externalIds: string[],
): Promise<Map<string, Prisma.Decimal>> {
  const lines = await loadReplacedLines(prisma, input, new Set(externalIds));
  const returned = new Map<string, Prisma.Decimal>();
  for (const ids of chunked([...lines.keys()])) {
    // site-scope-exempt: a tenant admin's import file may hold orders of every site (AUT-631)
    const bookings = await prisma.inventoryTransaction.findMany({
      where: {
        tenant_id: input.tenantId,
        type: {
          in: [
            TransactionType.ADJUSTMENT,
            TransactionType.WORKSHOP_CONSUMPTION,
          ],
        },
        parts_reservation: { workshop_task_line_item_id: { in: ids } },
      },
      select: {
        quantity: true,
        parts_reservation: { select: { workshop_task_line_item_id: true } },
      },
    });
    for (const { quantity, parts_reservation: slice } of bookings) {
      const line = lines.get(slice?.workshop_task_line_item_id ?? '') ?? '';
      returned.set(line, quantity.plus(returned.get(line) ?? 0));
    }
  }
  return returned;
}
