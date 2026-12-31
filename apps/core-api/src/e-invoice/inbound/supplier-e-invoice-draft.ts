/**
 * Turns the content of a received invoice into the lines of a purchase bill (AUT-4302). Pure: no
 * database, network or clock.
 */
import {
  type LegalEntityCountry,
  Prisma,
  PurchaseCostType,
  type PurchaseTaxCode,
} from '@prisma/client';
import {
  lineNetAmount,
  UNIT_PRICE_DECIMALS,
} from '../../common/utils/unit-price.js';
import { assertInvoiceDateInRange } from '../../purchase/purchase-invoice-date.js';
import {
  assertPurchaseInvoiceInput,
  calculateLineAmounts,
  purchaseTaxPolicyForCountry,
} from '../../purchase/purchase-invoice.helpers.js';
import {
  PURCHASE_INVOICE_LINE_DESCRIPTION_MAX_LENGTH,
  PURCHASE_INVOICE_NUMBER_MAX_LENGTH,
} from '../../purchase/dto/purchase-dto-limits.js';
import {
  MAX_DRAFT_LINES,
  purchaseTaxOf,
  type SupplierEInvoiceContent,
  type SupplierEInvoiceContentLine,
} from './supplier-e-invoice-content.js';

import Decimal = Prisma.Decimal;

const QUANTITY_DECIMALS = 3;
/** The highest quantity of a bill line. */
const MAX_QUANTITY = 99999;
/** UNTDID 7161: freight. */
const FREIGHT_CHARGE_CODE = 'FC';
const FALLBACK_DESCRIPTION = 'Position ohne Bezeichnung';
const PRICE_ROUNDING_DESCRIPTION = 'Rundung der Einzelpreise';

/** Unit codes of UN/ECE Recommendation 20 as units of our catalog. */
const UNITS: Readonly<Record<string, { unit: string; factor: string }>> = {
  H87: { unit: 'pcs', factor: '1' },
  C62: { unit: 'pcs', factor: '1' },
  EA: { unit: 'pcs', factor: '1' },
  LTR: { unit: 'l', factor: '1' },
  MLT: { unit: 'l', factor: '0.001' },
  MTR: { unit: 'm', factor: '1' },
  CMT: { unit: 'm', factor: '0.01' },
  MMT: { unit: 'm', factor: '0.001' },
  KGM: { unit: 'kg', factor: '1' },
  GRM: { unit: 'kg', factor: '0.001' },
  SET: { unit: 'set', factor: '1' },
};

export type DraftLine = {
  /** Null for the line with the price remainders. */
  eInvoiceLineNo: number | null;
  description: string;
  quantity: number;
  unitPrice: number;
  taxCode: PurchaseTaxCode;
  taxRate: number;
  costType?: PurchaseCostType;
};

/** Why the content cannot become a bill; `code` names the reason. */
class SupplierContentError extends Error {
  constructor(
    readonly finding: 'TAX_UNSUPPORTED' | 'CONTENT_UNSUPPORTED',
    readonly code?: string,
  ) {
    super(code ?? finding);
    this.name = 'SupplierContentError';
  }
}

/**
 * The quantity in a unit of our catalog. `unit` is null for a code that cannot be compared. Null when
 * the quantity cannot stand on a bill line.
 */
export function usableQuantity(
  line: Pick<SupplierEInvoiceContentLine, 'quantity' | 'unitCode'>,
): { quantity: Prisma.Decimal; unit: string | null } | null {
  if (line.quantity === null) return null;
  const code = line.unitCode ?? '';
  const known = Object.hasOwn(UNITS, code) ? UNITS[code] : null;
  const quantity = new Decimal(line.quantity).abs().mul(known?.factor ?? 1);
  if (
    quantity.isZero() ||
    quantity.gt(MAX_QUANTITY) ||
    quantity.decimalPlaces() > QUANTITY_DECIMALS
  ) {
    return null;
  }
  return { quantity, unit: known?.unit ?? null };
}

/**
 * One line per content line in file order, then one line per tax group with the cents that rounded
 * unit prices leave over, so the net sum of each group equals the file.
 */
export function buildDraftLines(content: SupplierEInvoiceContent): DraftLine[] {
  const remainders = new Map<string, { line: DraftLine; net: Decimal }>();
  const lines = content.lines.map((source) => {
    const net = netOf(source);
    const line = draftLine(source, net);
    const key = `${line.taxCode}:${line.taxRate}`;
    const sum = remainders.get(key)?.net ?? new Decimal(0);
    remainders.set(key, {
      line,
      net: sum.plus(net).minus(lineNetAmount(line.quantity, line.unitPrice)),
    });
    return line;
  });
  const rounding = [...remainders.values()]
    .filter(({ net }) => !net.isZero())
    .map(({ line, net }): DraftLine => ({
      eInvoiceLineNo: null,
      description: PRICE_ROUNDING_DESCRIPTION,
      quantity: net.lt(0) ? -1 : 1,
      unitPrice: net.abs().toNumber(),
      taxCode: line.taxCode,
      taxRate: line.taxRate,
    }));
  return [...lines, ...rounding];
}

function netOf(line: SupplierEInvoiceContentLine): Decimal {
  if (line.netAmount === null) {
    throw new SupplierContentError('CONTENT_UNSUPPORTED', 'LINE_AMOUNT');
  }
  return new Decimal(line.netAmount);
}

function draftLine(
  source: SupplierEInvoiceContentLine,
  net: Decimal,
): DraftLine {
  const tax = purchaseTaxOf(source);
  if (!tax) throw new SupplierContentError('TAX_UNSUPPORTED');
  // The price is never negative; the quantity carries the sign.
  const quantity = usableQuantity(source)?.quantity ?? new Decimal(1);
  return {
    eInvoiceLineNo: source.no,
    description: descriptionOf(source),
    quantity: (net.lt(0) ? quantity.negated() : quantity).toNumber(),
    unitPrice: net
      .abs()
      .div(quantity)
      .toDecimalPlaces(UNIT_PRICE_DECIMALS, Decimal.ROUND_HALF_UP)
      .toNumber(),
    taxCode: tax.taxCode,
    taxRate: Number(tax.taxRate),
    ...(source.kind === 'CHARGE' &&
    source.chargeReasonCode === FREIGHT_CHARGE_CODE
      ? { costType: PurchaseCostType.FREIGHT }
      : {}),
  };
}

const descriptionOf = (line: SupplierEInvoiceContentLine): string =>
  (line.name ?? line.description ?? FALLBACK_DESCRIPTION)
    .slice(0, PURCHASE_INVOICE_LINE_DESCRIPTION_MAX_LENGTH)
    .trim();

type DraftabilityInput = {
  number: string;
  issueDate: string | null;
  content: SupplierEInvoiceContent;
  country: LegalEntityCountry;
  /** YYYY-MM-DD. */
  today: string;
};

/**
 * Runs the same checks as saving the bill, so that a VALID e-invoice can always become a draft.
 * Returns why it cannot, or null.
 */
export function findContentProblem(
  input: DraftabilityInput,
): SupplierContentError | null {
  try {
    assertDraftable(input);
    return null;
  } catch (error) {
    if (error instanceof SupplierContentError) return error;
    const code = codeOf(error);
    // Anything without a code is a defect of ours, not of the file.
    if (!code) throw error;
    return code.startsWith('PURCHASE_INVOICE_TAX_')
      ? new SupplierContentError('TAX_UNSUPPORTED')
      : new SupplierContentError('CONTENT_UNSUPPORTED', code);
  }
}

function assertDraftable({
  number,
  issueDate,
  content,
  country,
  today,
}: DraftabilityInput): void {
  const unsupported = (code: string) =>
    new SupplierContentError('CONTENT_UNSUPPORTED', code);
  if (!issueDate) throw unsupported('ISSUE_DATE_MISSING');
  if (number.length > PURCHASE_INVOICE_NUMBER_MAX_LENGTH) {
    throw unsupported('NUMBER_TOO_LONG');
  }
  if (content.lines.length === 0) throw unsupported('LINES_MISSING');
  const items = buildDraftLines(content);
  if (items.length > MAX_DRAFT_LINES) throw unsupported('TOO_MANY_LINES');
  assertInvoiceDateInRange(issueDate, today);
  assertPurchaseInvoiceInput({
    vendorInvoiceNumber: number,
    invoiceDate: issueDate,
    dueDate: issueDate,
    items,
  });
  calculateLineAmounts(items, '', purchaseTaxPolicyForCountry(country));
}

/** The error code of an HTTP exception. */
function codeOf(error: unknown): string | null {
  const body = (
    error as { getResponse?: () => unknown } | null
  )?.getResponse?.();
  const code = (body as { code?: unknown } | undefined)?.code;
  return typeof code === 'string' ? code : null;
}
