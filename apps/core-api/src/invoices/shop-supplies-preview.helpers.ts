import { NotFoundException } from '@nestjs/common';
import {
  CostBearer,
  Prisma,
  WorkshopOrderPurpose,
  WorkshopOrderStatus,
} from '@prisma/client';
import { effectiveLineCostBearer } from './invoice-split.helpers.js';
import {
  draftLineInputsFromOrder,
  findWorkshopOrderForDraftInvoice,
  sortedBillableLinesOfTask,
  type WorkshopOrderForDraftInvoice,
} from './invoice-creation.helpers.js';
import {
  buildCurrentDraftLines,
  isSplitInvoicingEnabled,
  withoutCurrentRound,
} from './invoice-split-creation.helpers.js';
import { billedLineFilter } from './invoice-billing-rounds.helpers.js';
import { loadShopSuppliesSettings } from './shop-supplies.helpers.js';
import { loadLineTaxContext, resolveLineTaxRate } from './line-tax-rate.js';

export type ShopSuppliesPreview = {
  percent: string;
  net: string;
  tax_rate: string;
};

/** Without an unbilled line someone pays for, the draft builder refuses the order: there is nothing to preview. */
function hasInvoiceableLine(order: WorkshopOrderForDraftInvoice): boolean {
  const isBilled = billedLineFilter(order);
  return (order.tasks ?? []).some((task) =>
    sortedBillableLinesOfTask(task).some(
      (line) =>
        !isBilled(line.id) &&
        effectiveLineCostBearer(task, line) !== CostBearer.INTERNAL,
    ),
  );
}

/**
 * AUT-4048: the shop supplies line a draft of this order would get for the customer if it were
 * created now, built by the same function as the draft. Read only; null when there is none.
 */
export async function loadShopSuppliesPreview(
  tx: Prisma.TransactionClient,
  tenantId: string,
  siteId: string,
  orderId: string,
): Promise<ShopSuppliesPreview | null> {
  const order = await findWorkshopOrderForDraftInvoice(
    tx,
    tenantId,
    siteId,
    orderId,
  );
  if (!order) {
    throw new NotFoundException(`Workshop order ${orderId} not found`);
  }
  if (
    order.purpose === WorkshopOrderPurpose.STOCK_PREP ||
    order.status === WorkshopOrderStatus.CANCELLED
  ) {
    return null;
  }
  const shopSupplies = await loadShopSuppliesSettings(tx, tenantId, siteId);
  // AUT-4049: lines of earlier billing rounds are billed already; the current draft's own lines are not.
  const open = withoutCurrentRound(order);
  if (!shopSupplies || !hasInvoiceableLine(open)) {
    return null;
  }
  const tax = await loadLineTaxContext(tx, tenantId, siteId);
  // Line inputs only, no invoice items: what is still missing on a line blocks the draft, not the preview.
  const lines = (await isSplitInvoicingEnabled(tx, tenantId))
    ? await buildCurrentDraftLines(tx, {
        order: open,
        tenantId,
        orderSiteId: siteId,
        shopSupplies,
        costBearer: CostBearer.CUSTOMER,
        splitInvoicing: true,
        tolerateMissingPayer: true,
        tax,
      })
    : draftLineInputsFromOrder(open, shopSupplies);
  const line = lines?.find((candidate) => candidate.is_shop_supplies);
  if (!line) {
    return null;
  }
  return {
    percent: shopSupplies.percent.toString(),
    net: new Prisma.Decimal(line.unit_price ?? 0).toFixed(2),
    tax_rate: resolveLineTaxRate(line, tax).toFixed(2),
  };
}
