import { ConflictException } from '@nestjs/common';
import { CostBearer, Prisma } from '@prisma/client';
import type { DraftInvoiceLineItemInput } from './invoice-creation.helpers.js';
import { loadPayerBook } from './payer/third-party-payer.js';

export const RECALL_BILLING_CONFIRMATION_REQUIRED_CODE =
  'RECALL_BILLING_CONFIRMATION_REQUIRED';

type RecallOrder = {
  id: string;
  recall_billing_confirmed_at?: Date | null;
  tasks?: Array<{
    from_recall?: boolean;
    line_items?: Array<{ id: string }>;
  }>;
};

/**
 * AUT-4590: without split invoicing recall work lands on the customer's invoice although the
 * manufacturer normally pays. The first such draft needs a confirmation, which the order keeps.
 */
export async function assertRecallBillingConfirmed(
  tx: Prisma.TransactionClient,
  params: {
    tenantId: string;
    order: RecallOrder;
    /** The lines about to go on the customer's invoice. */
    lines: DraftInvoiceLineItemInput[];
    confirmed?: boolean;
  },
): Promise<void> {
  const { tenantId, order, lines, confirmed } = params;
  if (order.recall_billing_confirmed_at) return;
  const recallLineIds = new Set(
    (order.tasks ?? [])
      .filter((task) => task.from_recall)
      .flatMap((task) => (task.line_items ?? []).map((line) => line.id)),
  );
  if (!lines.some((line) => line.id && recallLineIds.has(line.id))) return;
  if (!confirmed) {
    throw new ConflictException({
      code: RECALL_BILLING_CONFIRMATION_REQUIRED_CODE,
      message:
        'The order has recall work, which the manufacturer normally pays. Confirm to bill the customer.',
    });
  }
  await tx.workshopOrder.updateMany({
    where: { id: order.id, tenant_id: tenantId },
    data: { recall_billing_confirmed_at: new Date() },
  });
}

/**
 * AUT-4590: recall tasks billed to a manufacturer or goodwill payer nobody can name yet. AUT-4587: a payer
 * chosen on the task counts, else the proposal that invoicing uses.
 */
export async function findRecallTasksWithoutPayer(
  tx: Prisma.TransactionClient,
  tenantId: string,
  order: {
    site_id: string | null;
    vehicle_id?: string | null;
    vehicle?: { make_brand_id: number | null } | null;
    tasks?: Array<{
      id: string;
      from_recall?: boolean;
      cost_bearer?: CostBearer;
      payer_customer_id?: string | null;
    }>;
  },
): Promise<string[]> {
  const recallTasks = (order.tasks ?? []).filter(
    (task) =>
      task.from_recall &&
      (task.cost_bearer === CostBearer.WARRANTY ||
        task.cost_bearer === CostBearer.GOODWILL),
  );
  if (recallTasks.length === 0) return [];
  const book = await loadPayerBook(tx, {
    tenantId,
    siteId: order.site_id!,
    vehicleId: order.vehicle_id ?? null,
    brandId: order.vehicle?.make_brand_id ?? null,
  });
  return recallTasks
    .filter(
      (task) =>
        !book.resolve(task.cost_bearer!, task.payer_customer_id ?? null, true)
          .payerCustomerId,
    )
    .map((task) => task.id);
}
