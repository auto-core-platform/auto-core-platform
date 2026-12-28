import { UnprocessableEntityException } from '@nestjs/common';
import { DiscountType, Prisma, type ShopSuppliesBase } from '@prisma/client';
import { computeDocumentAmounts } from '../invoices/document-amounts.js';
import {
  moneyString,
  quantityString,
  toMoney,
} from '../invoices/invoice-snapshot-v2.helpers.js';
import {
  computeShopSuppliesNet,
  SHOP_SUPPLIES_DESCRIPTION,
  type ShopSuppliesSettings,
} from '../invoices/shop-supplies.helpers.js';
import {
  buildWorkshopEstimateTotals,
  ESTIMATE_SHOP_SUPPLIES_LINE_ID,
  type WorkshopEstimateLine,
} from './workshop-estimate-lines.helpers.js';
import type { WorkshopEstimateSnapshot } from './workshop-estimate-snapshot.js';

/** AUT-3886: one task of a sent estimate that the customer can approve or decline as a whole. */
export type EstimateSnapshotTask = {
  task_id: string;
  title: string;
  mandatory: boolean;
};

/** Frozen at send: what is needed to price a part of the estimate later, without the live settings. */
export type EstimateSnapshotSelection = {
  tasks: EstimateSnapshotTask[];
  shop_supplies: {
    percent: string;
    base: ShopSuppliesBase;
    cap_net: string | null;
  } | null;
};

export function buildEstimateSnapshotSelection(
  tasks: ReadonlyArray<{ id: string; title: string; is_mandatory: boolean }>,
  lines: ReadonlyArray<WorkshopEstimateLine>,
  shopSupplies: ShopSuppliesSettings | null,
): EstimateSnapshotSelection {
  const offered = new Set(lines.map((line) => line.task_id));
  return {
    tasks: tasks
      .filter((task) => offered.has(task.id))
      .map((task) => ({
        task_id: task.id,
        title: task.title,
        mandatory: task.is_mandatory,
      })),
    shop_supplies: shopSupplies
      ? {
          percent: shopSupplies.percent.toString(),
          base: shopSupplies.base,
          cap_net: shopSupplies.cap_net?.toString() ?? null,
        }
      : null,
  };
}

/** Customers and advisors name a task by its position in the sent estimate, never by an internal id. */
export function estimateTaskChoices(snapshot: WorkshopEstimateSnapshot) {
  return (snapshot.selection?.tasks ?? []).map((task, index) => ({
    key: String(index + 1),
    task_id: task.task_id,
    title: task.title,
    mandatory: task.mandatory,
  }));
}

function selectionError(code: string, message: string) {
  return new UnprocessableEntityException({ code, message });
}

/** The task ids behind the declined keys, after checking that the estimate allows this selection. */
export function resolveDeclinedTaskIds(
  snapshot: WorkshopEstimateSnapshot,
  declinedKeys: readonly string[] | undefined,
): string[] {
  const keys = [...new Set(declinedKeys ?? [])];
  if (keys.length === 0) return [];
  const choices = new Map(
    estimateTaskChoices(snapshot).map((choice) => [choice.key, choice]),
  );
  const declined = keys.map((key) => {
    const choice = choices.get(key);
    if (!choice) {
      throw selectionError(
        'ESTIMATE_SELECTION_INVALID',
        'The selection names work that is not part of this estimate.',
      );
    }
    if (choice.mandatory) {
      throw selectionError(
        'ESTIMATE_TASK_MANDATORY',
        'Mandatory work cannot be declined on its own.',
      );
    }
    return choice.task_id;
  });
  if (declined.length === choices.size) {
    throw selectionError(
      'ESTIMATE_SELECTION_EMPTY',
      'Nothing is selected. Decline the whole estimate instead.',
    );
  }
  return declined;
}

function shopSuppliesBaseLine(line: WorkshopEstimateLine) {
  return {
    type: line.type,
    quantity: toMoney(line.quantity),
    unit_price: toMoney(line.unit_price),
    tax_rate: toMoney(line.tax_rate),
    line_discount_type: line.discount_percent ? DiscountType.PERCENTAGE : null,
    line_discount_value: line.discount_percent ?? null,
  };
}

/** The surcharge for the kept lines, at the highest VAT rate of its base, as the invoice computes it. */
function shopSuppliesLine(
  kept: WorkshopEstimateLine[],
  selection: EstimateSnapshotSelection | undefined,
): WorkshopEstimateLine[] {
  const settings = selection?.shop_supplies;
  if (!settings) return [];
  const net = computeShopSuppliesNet(kept.map(shopSuppliesBaseLine), {
    percent: new Prisma.Decimal(settings.percent),
    base: settings.base,
    cap_net:
      settings.cap_net === null ? null : new Prisma.Decimal(settings.cap_net),
    revenue_group: null,
  });
  if (net.lte(0)) return [];
  const rates = kept
    .filter(
      (line) =>
        (line.type === 'LABOR' && settings.base !== 'PARTS') ||
        (line.type === 'PART' && settings.base !== 'LABOR'),
    )
    .map((line) => toMoney(line.tax_rate));
  return [
    {
      source_line_id: ESTIMATE_SHOP_SUPPLIES_LINE_ID,
      type: 'FEE',
      item_no: '',
      description: SHOP_SUPPLIES_DESCRIPTION,
      quantity: quantityString(new Prisma.Decimal(1)),
      unit_price: moneyString(net),
      tax_rate: moneyString(Prisma.Decimal.max(...rates)),
      net: '0.00',
      tax: '0.00',
      gross: '0.00',
    },
  ];
}

function priced(lines: WorkshopEstimateLine[]): WorkshopEstimateLine[] {
  const amounts = computeDocumentAmounts(
    lines.map((line) => ({
      id: line.source_line_id,
      quantity: toMoney(line.quantity),
      unitPrice: toMoney(line.unit_price),
      grossUnitPrice:
        line.gross_unit_price != null ? toMoney(line.gross_unit_price) : null,
      taxRate: toMoney(line.tax_rate),
      lineDiscountType: line.discount_percent ? DiscountType.PERCENTAGE : null,
      lineDiscountValue: line.discount_percent
        ? toMoney(line.discount_percent)
        : null,
    })),
  );
  return lines.map((line) => {
    const amount = amounts.lines.get(line.source_line_id)!;
    return {
      ...line,
      net: moneyString(amount.net),
      tax: moneyString(amount.tax),
      gross: moneyString(amount.gross),
    };
  });
}

/**
 * The sent estimate without the declined tasks: lines and totals as the order and the invoice will price them.
 * With nothing declined it is the sent snapshot itself, so no amount can move.
 */
export function selectEstimate(
  snapshot: WorkshopEstimateSnapshot,
  declinedTaskIds: readonly string[] | null | undefined,
): Pick<WorkshopEstimateSnapshot, 'lines' | 'totals'> {
  if (!declinedTaskIds || declinedTaskIds.length === 0) {
    return { lines: snapshot.lines, totals: snapshot.totals };
  }
  const declined = new Set(declinedTaskIds);
  const kept = snapshot.lines.filter(
    (line) =>
      line.source_line_id !== ESTIMATE_SHOP_SUPPLIES_LINE_ID &&
      !(line.task_id && declined.has(line.task_id)),
  );
  const lines = priced([
    ...kept,
    ...shopSuppliesLine(kept, snapshot.selection),
  ]);
  return {
    lines,
    totals: {
      ...buildWorkshopEstimateTotals(lines),
      document_amounts: true,
    },
  };
}

/** The snapshot as approved: what later comparisons with the order use as their baseline. */
export function approvedSnapshot(
  snapshot: WorkshopEstimateSnapshot,
  declinedTaskIds: readonly string[] | null | undefined,
): WorkshopEstimateSnapshot {
  return { ...snapshot, ...selectEstimate(snapshot, declinedTaskIds) };
}
