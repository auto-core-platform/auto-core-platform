import { Prisma } from '@prisma/client';
import { resolveLegalEntityId } from '../finance/legal-entity-finance-settings.helpers.js';

/**
 * Legal entities whose lock date applies to a bill, resolved like in the accounting export: the entity stored on
 * the bill (AUT-2882); older bills without one use the entities of the sites of their purchase orders (a bill
 * spanning several entities must be open in every one of them), and a bill without order sites falls back to the
 * tenant's primary entity.
 */
export async function billLegalEntityIds(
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
