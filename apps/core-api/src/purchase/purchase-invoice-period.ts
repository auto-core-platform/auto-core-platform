import { Prisma } from '@prisma/client';
import { resolveLegalEntityId } from '../finance/legal-entity-finance-settings.helpers.js';
import { lockFinanceSettingsAndAssertOpen } from '../finance/fiscal-lock.helpers.js';

/**
 * AUT-2878: posting or cancelling a bill changes the books of the bill's period, so the lock date applies. The same
 * holds for the day of a payment or of its cancellation (AUT-4614).
 * The owner is resolved like in the accounting export: the legal entity stored on the bill (AUT-2882); older bills
 * without one use the entities of the sites of their purchase orders (a bill spanning several entities must be open
 * in every one of them), and a bill without order sites falls back to the tenant's primary entity.
 */
export async function assertBillPeriodOpen(
  tx: Prisma.TransactionClient,
  tenantId: string,
  invoiceId: string,
  date: Date,
): Promise<void> {
  const entityIds = await billLegalEntityIds(tx, tenantId, invoiceId);
  if (entityIds.size === 0) {
    await lockFinanceSettingsAndAssertOpen(tx, tenantId, date, null);
    return;
  }
  for (const entityId of entityIds) {
    await lockFinanceSettingsAndAssertOpen(tx, tenantId, date, entityId);
  }
}

async function billLegalEntityIds(
  tx: Prisma.TransactionClient,
  tenantId: string,
  invoiceId: string,
): Promise<Set<string>> {
  const bill = await tx.purchaseInvoice.findFirst({
    where: { id: invoiceId, tenant_id: tenantId },
    select: { legal_entity_id: true },
  });
  if (bill?.legal_entity_id) return new Set([bill.legal_entity_id]);
  const lines = await tx.purchaseInvoiceLine.findMany({
    where: { purchase_invoice_id: invoiceId, tenant_id: tenantId },
    select: {
      purchase_order_item: {
        select: {
          purchase_order: {
            select: { site: { select: { legal_entity_id: true } } },
          },
        },
      },
    },
  });
  const entityIds = new Set(
    (lines ?? []).flatMap((line) => {
      const id = line.purchase_order_item?.purchase_order.site?.legal_entity_id;
      return id ? [id] : [];
    }),
  );
  if (entityIds.size === 0) {
    const primary = await resolveLegalEntityId(tx, tenantId);
    if (primary) entityIds.add(primary);
  }
  return entityIds;
}
