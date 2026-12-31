import { BadRequestException, NotFoundException } from '@nestjs/common';
import {
  LegalEntityCountry,
  Prisma,
  PurchaseCostType,
  PurchaseTaxCode,
} from '@prisma/client';

import type { PrismaService } from '../prisma/prisma.service.js';
import { fitsUnitPrice, lineNetAmount } from '../common/utils/unit-price.js';
import { withCostTypes } from './purchase-cost-type.js';
import { SALES_ORDER_ALLOWED_TAX_RATES_BY_COUNTRY } from '../sales/helpers/sales-order-update.helpers.js';

import Decimal = Prisma.Decimal;

/** A collective bill with hundreds of lines takes longer than the 5 s default of an interactive transaction. */
export function billTransaction<T>(
  prisma: PrismaService,
  run: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  return prisma.$transaction(run, { timeout: 60_000, maxWait: 10_000 });
}

export type PoItemWithOrderVendor = {
  id: string;
  purchase_order: {
    vendor_id: string;
  };
};

export type LineInput = {
  purchaseOrderItemId?: string;
  vehiclePurchaseId?: string | null;
  description: string;
  quantity: number;
  unitPrice: number;
  taxRate?: number;
  taxCode?: PurchaseTaxCode;
  exportTaxRate?: number | null;
  costType?: PurchaseCostType | null;
  eInvoiceLineNo?: number | null;
  assignmentOpen?: boolean;
};

/** VAT rates an incoming bill may carry; `defaultRate` is the standard rate preselected for domestic lines. */
export type PurchaseTaxPolicy = {
  country: LegalEntityCountry;
  allowedRates: readonly number[];
  defaultRate: number;
};

/** Standard rate first: AT 20, DE 19 (same lists as sales, AUT-1536 / AUT-2883). */
export function purchaseTaxPolicyForCountry(
  country: LegalEntityCountry,
): PurchaseTaxPolicy {
  const allowedRates = SALES_ORDER_ALLOWED_TAX_RATES_BY_COUNTRY[country];
  return { country, allowedRates, defaultRate: allowedRates[0] };
}

/** Tax policy of the legal entity that owns the active site; the lookup is scoped to `tenantId`. */
export async function resolvePurchaseTaxPolicy(
  prisma: Pick<PrismaService, 'site'>,
  tenantId: string,
  siteId: string,
): Promise<PurchaseTaxPolicy> {
  const site = await prisma.site.findFirst({
    where: { id: siteId, tenant_id: tenantId },
    select: { legal_entity: { select: { country_iso: true } } },
  });
  if (!site) {
    throw new NotFoundException('Active site not found');
  }
  return purchaseTaxPolicyForCountry(site.legal_entity.country_iso);
}

export type CalculatedLineData = {
  tenant_id: string;
  purchase_order_item_id?: string;
  vehicle_purchase_id?: string;
  description: string;
  quantity: number;
  unit_price: number;
  tax_rate: number;
  tax_code: PurchaseTaxCode;
  export_tax_rate: number | null;
  line_total: Prisma.Decimal;
  cost_type?: PurchaseCostType;
  e_invoice_line_no?: number;
  assignment_open?: boolean;
};

type PurchaseInvoiceInput = {
  vendorInvoiceNumber: string;
  invoiceDate: string;
  dueDate: string;
  items: Array<{ description: string; unitPrice: number; quantity: number }>;
};

/** Rejects bills no one can use: blank number or description, due date before bill date, negative unit price. */
export function assertPurchaseInvoiceInput(input: PurchaseInvoiceInput): void {
  if (!input.vendorInvoiceNumber.trim()) {
    throw new BadRequestException({
      code: 'PURCHASE_INVOICE_NUMBER_REQUIRED',
      message: 'The vendor bill number must not be empty.',
    });
  }
  if (input.items.some((line) => !line.description.trim())) {
    throw new BadRequestException({
      code: 'PURCHASE_INVOICE_LINE_DESCRIPTION_REQUIRED',
      message: 'Every line needs a description.',
    });
  }
  if (new Date(input.dueDate) < new Date(input.invoiceDate)) {
    throw new BadRequestException({
      code: 'PURCHASE_INVOICE_DUE_BEFORE_INVOICE_DATE',
      message: 'The due date must not be before the bill date.',
    });
  }
  if (input.items.some((line) => line.unitPrice < 0)) {
    throw new BadRequestException({
      code: 'PURCHASE_INVOICE_UNIT_PRICE_NEGATIVE',
      message: 'The unit price must not be negative.',
    });
  }
  if (input.items.some((line) => line.quantity === 0)) {
    throw new BadRequestException({
      code: 'PURCHASE_INVOICE_QUANTITY_NOT_POSITIVE',
      message: 'Die Menge einer Zeile darf nicht 0 sein.',
    });
  }
}

export function aggregatePoItemTotals(
  items: Array<{ purchaseOrderItemId?: string; quantity: number }>,
): Map<string, number> {
  const poItemTotals = new Map<string, number>();

  for (const line of items) {
    if (!line.purchaseOrderItemId) continue;
    if (!(line.quantity > 0)) {
      throw new BadRequestException({
        code: 'PURCHASE_INVOICE_QUANTITY_NOT_POSITIVE',
        message:
          'The quantity of a line with a purchase order item must be greater than 0.',
      });
    }
    const currentTotal = poItemTotals.get(line.purchaseOrderItemId) ?? 0;
    poItemTotals.set(line.purchaseOrderItemId, currentTotal + line.quantity);
  }

  return poItemTotals;
}

/** Plausibility caps, below the numeric(10,3) / numeric(10,2) column limits (AUT-1543). */
const MAX_PURCHASE_INVOICE_QTY = 99999;
const MAX_PURCHASE_INVOICE_UNIT_PRICE = 99999.99;
const MAX_PURCHASE_INVOICE_TOTAL = 99999999.99;

function assertWithinLimit(value: number, max: number, code: string): void {
  if (Math.abs(value) > max) {
    throw new BadRequestException({
      code,
      message: `Value must not exceed ${max}.`,
      max,
    });
  }
}

/** Throws 400 with a field-specific code instead of a database overflow (500). */
function assertPurchaseInvoiceAmountsWithinLimits(
  line: Pick<LineInput, 'quantity' | 'unitPrice'>,
  lineTotal: number,
  runningTotal: number,
): void {
  assertWithinLimit(
    line.quantity,
    MAX_PURCHASE_INVOICE_QTY,
    'PURCHASE_INVOICE_QTY_TOO_LARGE',
  );
  assertWithinLimit(
    line.unitPrice,
    MAX_PURCHASE_INVOICE_UNIT_PRICE,
    'PURCHASE_INVOICE_UNIT_PRICE_TOO_LARGE',
  );
  assertWithinLimit(
    lineTotal,
    MAX_PURCHASE_INVOICE_TOTAL,
    'PURCHASE_INVOICE_TOTAL_TOO_LARGE',
  );
  assertWithinLimit(
    runningTotal,
    MAX_PURCHASE_INVOICE_TOTAL,
    'PURCHASE_INVOICE_TOTAL_TOO_LARGE',
  );
}

/** Rate for a line: DOMESTIC defaults to the country's standard rate, IG/RC/third country only allow 0 (default 0). */
function resolveTaxRate(
  taxCode: PurchaseTaxCode,
  taxRate: number | undefined,
  index: number,
  policy: PurchaseTaxPolicy,
): number {
  if (taxCode === PurchaseTaxCode.DOMESTIC) {
    return taxRate ?? policy.defaultRate;
  }
  if (taxRate !== undefined && taxRate !== 0) {
    throw new BadRequestException({
      code: 'PURCHASE_INVOICE_TAX_RATE_NOT_ALLOWED_FOR_TAX_CODE',
      field_issues: [
        {
          field: `items[${index}].taxRate`,
          code: 'PURCHASE_INVOICE_TAX_RATE_NOT_ALLOWED_FOR_TAX_CODE',
        },
      ],
      message:
        'Bei innergemeinschaftlichem Erwerb, Reverse Charge und Drittland muss der Steuersatz 0 % sein.',
    });
  }
  return 0;
}

const MAX_QUANTITY_DECIMALS = 3;

/** Price with more than 4 and quantity with more than 3 decimals are rejected, never rounded silently. */
function assertDecimalPlaces(line: Pick<LineInput, 'quantity' | 'unitPrice'>) {
  if (!fitsUnitPrice(line.unitPrice)) {
    throw new BadRequestException({
      code: 'PURCHASE_INVOICE_UNIT_PRICE_TOO_MANY_DECIMALS',
      message: 'Der Preis darf höchstens 4 Nachkommastellen haben.',
    });
  }
  if (new Decimal(line.quantity).decimalPlaces() > MAX_QUANTITY_DECIMALS) {
    throw new BadRequestException({
      code: 'PURCHASE_INVOICE_QUANTITY_TOO_MANY_DECIMALS',
      message: 'Die Menge darf höchstens 3 Nachkommastellen haben.',
    });
  }
}

/** A bill must be worth paying: sum 0 or negative is rejected (a supplier credit note is a separate document later). */
export function assertPurchaseInvoiceTotalPositive(
  total: Prisma.Decimal.Value,
): void {
  if (new Decimal(total).lte(0)) {
    throw new BadRequestException({
      code: 'PURCHASE_INVOICE_TOTAL_NOT_POSITIVE',
      message:
        'Die Rechnungssumme muss größer als 0 sein. Eine Gutschrift des Lieferanten wird später als eigener Beleg erfasst.',
    });
  }
}

/** Sum of the stored (already rounded) line totals: the one way the header total is formed. */
export function sumLineTotals(
  lines: ReadonlyArray<{ line_total: Prisma.Decimal.Value }>,
): Prisma.Decimal {
  return lines.reduce((sum, line) => sum.plus(line.line_total), new Decimal(0));
}

const roundMoney = (value: Prisma.Decimal): Prisma.Decimal =>
  value.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

/** AUT-4302: a line with an order item or a car is never open. */
function eInvoiceLineData(
  line: LineInput,
): Pick<CalculatedLineData, 'e_invoice_line_no' | 'assignment_open'> {
  return {
    ...(line.eInvoiceLineNo ? { e_invoice_line_no: line.eInvoiceLineNo } : {}),
    ...(line.assignmentOpen &&
    !line.purchaseOrderItemId &&
    !line.vehiclePurchaseId
      ? { assignment_open: true }
      : {}),
  };
}

/** Per line: net = round(qty x price), tax = round(net x rate), total = net + tax; the header is the sum of the lines. */
export function calculateLineAmounts(
  items: LineInput[],
  tenantId: string,
  policy: PurchaseTaxPolicy,
): { linesData: CalculatedLineData[]; totalAmount: Prisma.Decimal } {
  let totalAmount = new Decimal(0);
  const linesData = items.map((line, index) => {
    assertDecimalPlaces(line);
    const lineNet = lineNetAmount(line.quantity, line.unitPrice);
    const taxCode = line.taxCode ?? PurchaseTaxCode.DOMESTIC;
    const taxRate = resolveTaxRate(taxCode, line.taxRate, index, policy);
    if (!policy.allowedRates.includes(taxRate)) {
      const rates = policy.allowedRates.join(', ');
      throw new BadRequestException({
        code: 'PURCHASE_INVOICE_TAX_RATE_NOT_ALLOWED',
        message: `The VAT rate must be one of ${rates} percent.`,
        rates,
      });
    }
    // Non-domestic codes always carry rate 0, so the payable is the net amount.
    const lineTax = roundMoney(lineNet.mul(taxRate).div(100));
    const lineTotal = lineNet.plus(lineTax);
    totalAmount = totalAmount.plus(lineTotal);
    assertPurchaseInvoiceAmountsWithinLimits(
      line,
      lineTotal.toNumber(),
      totalAmount.toNumber(),
    );

    return {
      tenant_id: tenantId,
      purchase_order_item_id: line.purchaseOrderItemId,
      vehicle_purchase_id: line.vehiclePurchaseId ?? undefined,
      description: line.description,
      quantity: line.quantity,
      unit_price: line.unitPrice,
      tax_rate: taxRate,
      tax_code: taxCode,
      export_tax_rate: resolveExportTaxRate(
        taxCode,
        line.exportTaxRate,
        policy,
      ),
      line_total: lineTotal,
      ...(line.costType ? { cost_type: line.costType } : {}),
      ...eInvoiceLineData(line),
    };
  });
  if (linesData.length > 0) assertPurchaseInvoiceTotalPositive(totalAmount);

  return { linesData, totalAmount };
}

type ExistingLine = {
  purchase_order_item_id: string | null;
  description: string;
};

/**
 * An update replaces all lines, and lines have no stable identity. A stored value
 * belongs to an item only if every stored line with the same key (order item,
 * else same description) has that same value.
 */
function storedValueByLine<Line extends ExistingLine, Value>(
  existing: readonly Line[],
  read: (line: Line) => Value,
): (item: LineInput) => { value: Value } | undefined {
  const keyOf = (orderItemId: string | null | undefined, text: string) =>
    orderItemId ?? `text:${text.trim()}`;
  const stored = new Map<string, Set<Value>>();
  for (const line of existing) {
    const key = keyOf(line.purchase_order_item_id, line.description);
    stored.set(key, (stored.get(key) ?? new Set<Value>()).add(read(line)));
  }
  return (item) => {
    const values = stored.get(
      keyOf(item.purchaseOrderItemId, item.description),
    );
    if (values?.size !== 1) return undefined;
    const [value] = values;
    return { value };
  };
}

/** An item that omits `exportTaxRate` keeps the stored rate. */
export function carryOverExportTaxRates(
  items: LineInput[],
  existing: readonly (ExistingLine & {
    export_tax_rate: Prisma.Decimal | null;
  })[],
): LineInput[] {
  const storedRate = storedValueByLine(existing, (line) =>
    line.export_tax_rate === null ? null : Number(line.export_tax_rate),
  );
  return items.map((item) => {
    if (item.exportTaxRate !== undefined) return item;
    const rate = storedRate(item)?.value;
    return rate == null ? item : { ...item, exportTaxRate: rate };
  });
}

/** An item that omits `costType` keeps the stored one, also a stored "none". */
export function carryOverCostTypes(
  items: LineInput[],
  existing: readonly (ExistingLine & { cost_type: PurchaseCostType | null })[],
): LineInput[] {
  const storedCostType = storedValueByLine(existing, (line) => line.cost_type);
  return items.map((item) => {
    if (item.costType !== undefined) return item;
    const stored = storedCostType(item);
    return stored ? { ...item, costType: stored.value } : item;
  });
}

/** The items of an update, completed with what the replaced lines and the supplier hold. */
export function replacementLineItems(
  items: LineInput[],
  draft: {
    vendor_id: string;
    lines: Parameters<typeof carryOverExportTaxRates>[1] &
      Parameters<typeof carryOverCostTypes>[1];
  },
  vendor: { id: string; default_cost_type: PurchaseCostType | null },
): LineInput[] {
  // Another supplier means another default, so nothing is carried over.
  const kept = draft.vendor_id === vendor.id ? draft.lines : [];
  return withCostTypes(
    carryOverCostTypes(carryOverExportTaxRates(items, draft.lines), kept),
    vendor.default_cost_type,
  );
}

export function resolveExportTaxRate(
  taxCode: PurchaseTaxCode,
  exportTaxRate: number | null | undefined,
  policy: PurchaseTaxPolicy,
): number | null {
  // Only the DE (DATEV) export uses a reference rate; other countries store none.
  if (
    policy.country !== 'DE' ||
    (taxCode !== PurchaseTaxCode.INTRA_COMMUNITY &&
      taxCode !== PurchaseTaxCode.REVERSE_CHARGE)
  ) {
    return null;
  }
  if (exportTaxRate !== undefined && exportTaxRate !== null) {
    if (exportTaxRate !== 19 && exportTaxRate !== 7) {
      throw new BadRequestException({
        code: 'PURCHASE_INVOICE_EXPORT_TAX_RATE_INVALID',
        message: 'Der Export-Steuersatz muss 19 % oder 7 % sein.',
      });
    }
    return exportTaxRate;
  }
  return 19;
}

export function poItemNotFound(): NotFoundException {
  return new NotFoundException({
    code: 'PURCHASE_ORDER_ITEM_NOT_FOUND',
    message: 'Purchase order item not found.',
  });
}

/** The linked order lines must exist and belong to the bill's vendor; the quantity is the paper's (AUT-4594). */
export function assertPoItemsOfVendor(
  poItemsById: Map<string, PoItemWithOrderVendor>,
  poItemTotals: Map<string, number>,
  vendorId: string,
): void {
  for (const poItemId of poItemTotals.keys()) {
    if (poItemsById.get(poItemId)?.purchase_order.vendor_id !== vendorId) {
      throw poItemNotFound();
    }
  }
}

/** Case- and whitespace-insensitive form of a vendor's own bill number (AUT-1524). */
export function normalizeVendorInvoiceNumber(value: string): string {
  return value.replace(/\s+/g, '').toLowerCase();
}

/**
 * AUT-3253: serializes number check and write per tenant and vendor. Under READ COMMITTED a parallel
 * transaction's uncommitted bill is invisible; the second one waits until the first has committed.
 */
export async function lockVendorBillNumbers(
  tx: Prisma.TransactionClient,
  tenantId: string,
  vendorId: string,
): Promise<void> {
  const executeRaw = tx['$executeRaw'].bind(tx) as (
    query: TemplateStringsArray,
    ...values: unknown[]
  ) => Promise<unknown>;
  const key = `purchase_invoice_number:${tenantId}:${vendorId}`;
  await executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}::text, 0))`;
}
