import {
  CostBearer,
  Prisma,
  WorkshopLineItemType,
  WorkshopPartLineExecutionStatus,
} from '@prisma/client';
import {
  effectiveLineCostBearer,
  splitGoodwillLine,
} from '../invoices/invoice-split.helpers.js';
import { PACKAGE_TEXT_ITEM_NO } from '../labor/package/labor-package-expand.js';
import { DEFAULT_VAT_RATE } from '../invoices/invoice-creation.helpers.js';
import {
  buildTotalsSnapshot,
  halfUpTax,
  moneyString,
  quantityString,
  toMoney,
} from '../invoices/invoice-snapshot-v2.helpers.js';

/** One priced line as it appears on the estimate. Money fields are strings with two decimals. */
export type WorkshopEstimateLine = {
  source_line_id: string;
  type: WorkshopLineItemType;
  item_no: string;
  description: string;
  quantity: string;
  unit_price: string;
  tax_rate: string;
  net: string;
  tax: string;
  gross: string;
};

export type EstimateSourceLine = {
  id: string;
  type: WorkshopLineItemType;
  item_no: string;
  description: string;
  quantity: Prisma.Decimal;
  unit_price: Prisma.Decimal;
  part_execution_status: WorkshopPartLineExecutionStatus | null;
  fitment_notes?: string | null;
  package_version_id: string | null;
  /** AUT-640: null/omitted = the task's cost bearer. */
  cost_bearer?: CostBearer | null;
  customer_share_pct?: Prisma.Decimal | null;
};

export type EstimateCustomerSendBlockerCode =
  'ZERO_UNIT_PRICE' | 'CLAIMED_FITMENT';

export type EstimateCustomerSendBlocker = {
  code: EstimateCustomerSendBlockerCode;
  source_line_id: string;
  item_no: string;
  description: string;
};

export type EstimateSourceTask = {
  cost_bearer?: CostBearer | null;
  line_items: EstimateSourceLine[];
};

/**
 * AUT-640: the customer sees only what the customer pays: warranty and internal lines are left
 * out, goodwill lines are cut down to the customer share. Single-bearer orders pass unchanged.
 */
function customerShareOfTaskLines(
  task: EstimateSourceTask,
): EstimateSourceLine[] {
  return task.line_items.flatMap((line) => {
    const bearer = effectiveLineCostBearer(task, line);
    if (bearer === CostBearer.CUSTOMER) return [line];
    if (bearer !== CostBearer.GOODWILL) return [];
    const { customer } = splitGoodwillLine(line);
    return customer ? [customer] : [];
  });
}

/**
 * Labor and part lines of the order. Cancelled part lines are dropped, the same
 * rule the invoice draft uses, so an estimate and the later invoice price the
 * same work.
 */
export function collectEstimateSourceLines(
  tasks: EstimateSourceTask[],
): EstimateSourceLine[] {
  return tasks
    .flatMap(customerShareOfTaskLines)
    .filter(
      (line) =>
        line.part_execution_status !==
        WorkshopPartLineExecutionStatus.CANCELLED,
    );
}

export function buildWorkshopEstimateLines(
  sources: EstimateSourceLine[],
  taxRate: Prisma.Decimal = DEFAULT_VAT_RATE,
): WorkshopEstimateLine[] {
  return sources.map((line) => {
    const quantity = toMoney(line.quantity);
    const unitPrice = toMoney(line.unit_price);
    const net = quantity.mul(unitPrice);
    const tax = halfUpTax(net, taxRate);
    return {
      source_line_id: line.id,
      type: line.type,
      item_no: line.item_no,
      description: line.description,
      quantity: quantityString(quantity),
      unit_price: moneyString(unitPrice),
      tax_rate: moneyString(taxRate),
      net: moneyString(net),
      tax: moneyString(tax),
      gross: moneyString(net.add(tax)),
    };
  });
}

function isPackageTextLine(line: EstimateSourceLine): boolean {
  return (
    line.type === WorkshopLineItemType.FEE &&
    line.item_no === PACKAGE_TEXT_ITEM_NO &&
    Boolean(line.package_version_id)
  );
}

export function collectEstimateCustomerSendBlockers(
  sources: EstimateSourceLine[],
): EstimateCustomerSendBlocker[] {
  const blockers: EstimateCustomerSendBlocker[] = [];
  for (const line of sources) {
    if (toMoney(line.unit_price).isZero() && !isPackageTextLine(line)) {
      blockers.push({
        code: 'ZERO_UNIT_PRICE',
        source_line_id: line.id,
        item_no: line.item_no,
        description: line.description,
      });
      continue;
    }
    const fitmentNotes = line.fitment_notes?.trim() ?? '';
    if (fitmentNotes.length > 0) {
      blockers.push({
        code: 'CLAIMED_FITMENT',
        source_line_id: line.id,
        item_no: line.item_no,
        description: line.description,
      });
    }
  }
  return blockers;
}

export function buildWorkshopEstimateTotals(lines: WorkshopEstimateLine[]) {
  return buildTotalsSnapshot(
    lines.map((line) => ({
      net: line.net,
      tax: line.tax,
      gross: line.gross,
      tax_rate: line.tax_rate,
    })),
  );
}
