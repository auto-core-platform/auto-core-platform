import { CostBearer, Prisma, WorkshopLineItemType } from '@prisma/client';
import type { Prisma as PrismaNamespace } from '@prisma/client';
import {
  loadLineTaxContext,
  resolveLineTaxRate,
} from '../invoices/line-tax-rate.js';
import { convertGrossUnitPriceToNet } from '../invoices/invoice-snapshot-v2.js';

export const LOANER_FEE_ITEM_NO = 'LEIH';
export const LOANER_FEE_DESCRIPTION = 'Leihwagen';

const MS_PER_DAY = 24 * 60 * 60 * 1000;

/** Billable loaner days: at least one; optional override from MCP `quantity_days`. */
export function resolveLoanerFeeQuantityDays(
  plannedFromIso: string,
  plannedToIso: string,
  quantityDaysOverride?: number,
): number {
  if (
    quantityDaysOverride !== undefined &&
    Number.isFinite(quantityDaysOverride) &&
    quantityDaysOverride > 0
  ) {
    return quantityDaysOverride;
  }
  const fromMs = Date.parse(plannedFromIso);
  const toMs = Date.parse(plannedToIso);
  if (!Number.isFinite(fromMs) || !Number.isFinite(toMs) || toMs <= fromMs) {
    return 1;
  }
  const rawDays = Math.ceil((toMs - fromMs) / MS_PER_DAY);
  return Math.max(1, rawDays);
}

/** VAT of a loaner fee line at the site: the fee revenue group, else the country's standard rate (AUT-4343). */
export async function loadLoanerFeeVatRate(
  db: PrismaNamespace.TransactionClient,
  tenantId: string,
  siteId: string,
): Promise<Prisma.Decimal> {
  const tax = await loadLineTaxContext(db, tenantId, siteId);
  return resolveLineTaxRate({ type: WorkshopLineItemType.FEE }, tax);
}

/** AUT-3986: the daily rate and entered fee include VAT; the invoice shows the VAT inside that amount. */
export function buildLoanerFeeLineItemData(params: {
  tenantId: string;
  workshopTaskId: string;
  unitPriceCents: number;
  quantityDays: number;
  vatRate: Prisma.Decimal;
  /** AUT-4641: a line ACP adds states who pays it, never taking it from the task. */
  costBearer: CostBearer;
}): PrismaNamespace.WorkshopTaskLineItemUncheckedCreateInput {
  const grossUnitPrice = new Prisma.Decimal(params.unitPriceCents).div(100);
  return {
    tenant_id: params.tenantId,
    workshop_task_id: params.workshopTaskId,
    cost_bearer: params.costBearer,
    type: WorkshopLineItemType.FEE,
    part_execution_status: null,
    item_no: LOANER_FEE_ITEM_NO,
    description: LOANER_FEE_DESCRIPTION,
    quantity: new Prisma.Decimal(params.quantityDays),
    unit_price: convertGrossUnitPriceToNet(grossUnitPrice, params.vatRate),
    gross_unit_price: grossUnitPrice,
    labor_operation_id: null,
  };
}
