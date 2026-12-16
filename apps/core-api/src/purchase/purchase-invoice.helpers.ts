import {
  BadRequestException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Prisma, PurchaseTaxCode } from '@prisma/client';

import Decimal = Prisma.Decimal;

export type PoItemWithOrderVendor = {
  id: string;
  quantity_received: Prisma.Decimal | number;
  quantity_invoiced: Prisma.Decimal | number;
  catalog_item?: { sku: string } | null;
  purchase_order: {
    vendor_id: string;
  };
};

export type LineInput = {
  purchaseOrderItemId?: string;
  description: string;
  quantity: number;
  unitPrice: number;
  taxRate?: number;
  taxCode?: PurchaseTaxCode;
};

/** Valid Austrian VAT rates for incoming bills (AUT-1536). */
export const ALLOWED_PURCHASE_TAX_RATES: readonly number[] = [0, 10, 13, 20];

export type CalculatedLineData = {
  tenant_id: string;
  purchase_order_item_id?: string;
  description: string;
  quantity: number;
  unit_price: number;
  tax_rate: number;
  tax_code: PurchaseTaxCode;
  line_total: number;
};

type PurchaseInvoiceInput = {
  vendorInvoiceNumber: string;
  invoiceDate: string;
  dueDate: string;
  items: Array<{ description: string; unitPrice: number }>;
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

/** Rate for a line: DOMESTIC defaults to 20, IG/RC/third country only allow 0 (default 0). */
function resolveTaxRate(
  taxCode: PurchaseTaxCode,
  taxRate: number | undefined,
  index: number,
): number {
  if (taxCode === PurchaseTaxCode.DOMESTIC) {
    return taxRate ?? 20;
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

export function calculateLineAmounts(
  items: LineInput[],
  tenantId: string,
): { linesData: CalculatedLineData[]; totalAmount: number } {
  let totalAmount = 0;
  const linesData = items.map((line, index) => {
    const lineNet = line.quantity * line.unitPrice;
    const taxCode = line.taxCode ?? PurchaseTaxCode.DOMESTIC;
    const taxRate = resolveTaxRate(taxCode, line.taxRate, index);
    if (!ALLOWED_PURCHASE_TAX_RATES.includes(taxRate)) {
      throw new BadRequestException({
        code: 'PURCHASE_INVOICE_TAX_RATE_NOT_ALLOWED',
        message: 'The VAT rate must be one of 0, 10, 13 or 20 percent.',
      });
    }
    // Non-domestic codes always carry rate 0, so the payable is the net amount.
    const lineTotal = lineNet + lineNet * (taxRate / 100);
    totalAmount += lineTotal;
    assertPurchaseInvoiceAmountsWithinLimits(line, lineTotal, totalAmount);

    return {
      tenant_id: tenantId,
      purchase_order_item_id: line.purchaseOrderItemId,
      description: line.description,
      quantity: line.quantity,
      unit_price: line.unitPrice,
      tax_rate: taxRate,
      tax_code: taxCode,
      line_total: lineTotal,
    };
  });

  return { linesData, totalAmount };
}

function poItemNotFound(): NotFoundException {
  return new NotFoundException({
    code: 'PURCHASE_ORDER_ITEM_NOT_FOUND',
    message: 'Purchase order item not found.',
  });
}

export function validatePoItemsAvailability(
  poItemsById: Map<string, PoItemWithOrderVendor>,
  poItemTotals: Map<string, number>,
  vendorId: string,
): void {
  for (const [poItemId, requestedQuantity] of poItemTotals) {
    const poItem = poItemsById.get(poItemId);
    if (!poItem) {
      throw poItemNotFound();
    }

    if (poItem.purchase_order.vendor_id !== vendorId) {
      throw poItemNotFound();
    }

    const pending = new Decimal(poItem.quantity_received).sub(
      poItem.quantity_invoiced,
    );
    if (new Decimal(requestedQuantity).gt(pending)) {
      throw new UnprocessableEntityException({
        code: 'PURCHASE_INVOICE_QTY_EXCEEDS_PENDING',
        message: 'Invoiced quantity exceeds the pending receipt.',
        sku: poItem.catalog_item?.sku ?? '',
        requested: String(requestedQuantity),
        pending: pending.toString(),
      });
    }
  }
}

/** Case- and whitespace-insensitive form of a vendor's own bill number (AUT-1524). */
export function normalizeVendorInvoiceNumber(value: string): string {
  return value.replace(/\s+/g, '').toLowerCase();
}
