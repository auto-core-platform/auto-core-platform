import type { Prisma } from '@prisma/client';
import {
  REVERSAL_LEDGER_INCLUDE,
  stockKeyOf,
  type ReversalLedgerRow,
  type ReversalReceipt,
  type ReversalStock,
} from './purchase-receipt-reversal.plan.js';

/** The ledger rows the receipts posted and the current stock of their bins. */
export async function loadReversalStockState(
  client: Pick<
    Prisma.TransactionClient,
    'inventoryTransaction' | 'inventoryStock'
  >,
  tenantId: string,
  siteId: string,
  receipts: readonly ReversalReceipt[],
): Promise<{
  ledgerRows: Map<string, ReversalLedgerRow>;
  stocks: Map<string, ReversalStock>;
}> {
  const ids = receipts.flatMap((receipt) =>
    receipt.lines.flatMap((line) =>
      line.ledger_transaction_id ? [line.ledger_transaction_id] : [],
    ),
  );
  if (ids.length === 0) {
    return { ledgerRows: new Map(), stocks: new Map() };
  }
  const rows = await client.inventoryTransaction.findMany({
    where: { tenant_id: tenantId, site_id: siteId, id: { in: ids } },
    include: REVERSAL_LEDGER_INCLUDE,
  });
  const stocks = await client.inventoryStock.findMany({
    where: {
      tenant_id: tenantId,
      site_id: siteId,
      OR: rows.map((row) => ({
        catalog_item_id: row.item_id,
        location_id: row.location_id,
      })),
    },
  });
  return {
    ledgerRows: new Map(rows.map((row) => [row.id, row])),
    stocks: new Map(
      stocks.map((stock) => [
        stockKeyOf(stock.catalog_item_id, stock.location_id),
        stock,
      ]),
    ),
  };
}
