import type { SnapshotTaxCase } from './tax-case/tax-case.js';
import {
  customFieldBlocksSnapshot,
  type SnapshotCustomFieldBlock,
} from './invoice-snapshot-custom-fields.js';
import { UnprocessableEntityException } from '@nestjs/common';
import type { DeductedDownPayment } from './down-payment-settlement.js';
import { pickSalutationSnapshot } from '../customer/customer-salutation.js';
import {
  CustomerType,
  type CustomerSalutation,
  DiscountType,
  InvoiceItemNonRevenue,
  InvoiceLineKind,
  InvoiceTaxMode,
  Prisma,
  type Customer,
  type Invoice,
  type InvoiceItem,
  type LegalEntity,
  type Vehicle,
} from '@prisma/client';
import {
  payerReferenceSnapshot,
  type InvoicePayerReference,
} from './invoice-payer-reference.helpers.js';
import type {
  InvoiceDocumentReferences,
  InvoiceLineReferences,
} from './invoice-document-references.helpers.js';
import {
  snapshotLineClaims,
  warrantyClaimsSnapshot,
  type InvoiceWarrantyClaim,
} from './invoice-warranty-claims.js';
import type { ResolvedAccountingAllocation } from '../finance/accounting-profile/accounting-profile.types.js';
import { assertMarginSchemeSellerCountrySupported } from './margin-scheme-legal-notes.js';
import type { DocumentSnapshotLocaleFields } from '../common/i18n/document-snapshot-locale.js';
import { buildDocumentSnapshotLocaleFields } from '../common/i18n/document-snapshot-locale.js';
import {
  DEFAULT_DISPLAY_LANGUAGE,
  type DisplayLanguage,
} from '../common/i18n/display-language.js';
import {
  calendarDateInTimeZone,
  DEFAULT_INVOICE_TIME_ZONE,
} from '../sales/helpers/invoice-number.helpers.js';
import { CORE_VAT_LINE_KINDS } from './core-lines.js';
import type { NovaDetails } from './invoice-nova.js';
import {
  fillPaymentTermsDays,
  IMMEDIATE_PAYMENT_TERMS_TEXT,
  standardPaymentTermsText,
} from './invoice-payment-terms-text.js';

export const INVOICE_PAYMENT_TERMS_MISSING_CODE =
  'INVOICE_PAYMENT_TERMS_MISSING';

/** AUT-4520: "sofort". NULL (customers from before the setting) is on account. */
export function paysImmediately(
  customer: Partial<Pick<Customer, 'payment_mode'>> | null | undefined,
): boolean {
  return customer?.payment_mode === 'IMMEDIATE';
}

export function resolveInvoicePaymentTermsDays(
  customer: Pick<Customer, 'payment_terms_days'> &
    Partial<Pick<Customer, 'payment_mode'>>,
  seller: { payment_terms_days?: number | null },
): number {
  // AUT-4520: "sofort" is due on the invoice day, whatever days are stored.
  if (paysImmediately(customer)) return 0;
  const days = customer.payment_terms_days ?? seller.payment_terms_days;
  if (
    days === null ||
    days === undefined ||
    !Number.isInteger(days) ||
    days < 0
  ) {
    throw new UnprocessableEntityException({
      code: INVOICE_PAYMENT_TERMS_MISSING_CODE,
      message:
        'Payment terms days must be configured on the customer or legal entity before issuing an invoice.',
    });
  }

  return days;
}

export function resolveInvoicePaymentTermsText(
  customer: Pick<Customer, 'payment_terms_text'> &
    Partial<Pick<Customer, 'payment_mode'>>,
  seller: { payment_terms_text?: string | null },
  days: number,
  documentLocale: DisplayLanguage = DEFAULT_DISPLAY_LANGUAGE,
): string {
  const customerText = customer.payment_terms_text?.trim();
  if (customerText) return fillPaymentTermsDays(customerText, days);
  // The company text usually names a payment period, which "sofort" does not have.
  if (paysImmediately(customer)) {
    return IMMEDIATE_PAYMENT_TERMS_TEXT[documentLocale];
  }
  const sellerText = seller.payment_terms_text?.trim();
  return sellerText
    ? fillPaymentTermsDays(sellerText, days)
    : standardPaymentTermsText(days, documentLocale);
}

export const INVOICE_SNAPSHOT_SCHEMA_VERSION = 2;
export const INVOICE_SNAPSHOT_TEMPLATE_VERSION = 'invoice-pdf-v1';
export const INVOICE_BRANDED_TEMPLATE_VERSION = 'invoice-brand-v1';
export const INVOICE_SNAPSHOT_COUNTRY_PROFILE_VERSION = 'legal-invoicing-v1';

export type InvoiceSnapshotV2Branding = {
  schema_version: 1;
  profile_id: string | null;
  profile_revision: number;
  preset_id: 'standard-v1';
  renderer_version: typeof INVOICE_BRANDED_TEMPLATE_VERSION;
  font_id: 'acp-sans-v1';
  tokens: {
    primary_color: string;
    secondary_color: string;
    header_band: 'none' | 'primary' | 'secondary';
    footer_band: 'none' | 'primary' | 'secondary';
    header_text: string;
    footer_text: string;
  };
  logo: null | {
    asset_id: string;
    bucket: string;
    key: string;
    generation: string;
    sha256: string;
    mime_type: 'image/png';
    width: number;
    height: number;
  };
  resolved_at: string;
};

export type InvoiceSnapshotV2Seller = {
  name: string;
  country_iso: 'AT' | 'DE';
  address_street: string;
  address_line2: string | null;
  address_zip: string;
  address_city: string;
  tax_number: string | null;
  vat_id: string | null;
  iban: string | null;
  bic: string | null;
  bank_name: string | null;
  email: string | null;
  phone: string | null;
  registration_number: string | null;
  registration_court: string | null;
  representatives: string | null;
};

export type InvoiceSnapshotV2Item = {
  id: string;
  /** Zero-based display order; absent on snapshots committed before AUT-2540. */
  position?: number;
  description: string;
  quantity: string;
  unit_price: string;
  tax_rate: string;
  /** AUT-4368: reason of a 0 % line; absent otherwise. */
  tax_reason?: string;
  /** AUT-4352: the line is a fixed price; absent otherwise. */
  is_fixed_price?: boolean;
  /** AUT-4775: the line is given away; absent otherwise. */
  is_free_of_charge?: boolean;
  /** AUT-4228: warranty claim of the line; absent otherwise. */
  warranty_claim_id?: string;
  line_discount_type: string | null;
  line_discount_value: string | null;
  net: string;
  tax: string;
  gross: string;
  /** AUT-3334: net after the line discount only; absent unless the invoice discount reduced this line. */
  net_before_invoice_discount?: string;
  revenue_group_name: string | null;
  accounting_allocation: ResolvedAccountingAllocation;
  /** AUT-4550: money that is not revenue; absent on every other line. */
  non_revenue?: InvoiceItemNonRevenue;
  /** AUT-4555: NoVA lines only. */
  nova_details?: NovaDetails;
  /** AUT-644: absent on ordinary lines. */
  line_kind?: InvoiceLineKind;
  linked_line_id?: string;
  core_value_net?: string;
  /** AUT-644: deposit lines only: where a later refund is booked. */
  refund_allocation?: ResolvedAccountingAllocation;
  /** AUT-4423: absent without a value and on older snapshots. */
  unit?: string;
  part_number?: string;
};

export type InvoiceSnapshotV2TaxBucket = {
  rate: string;
  net: string;
  tax: string;
  gross: string;
  /** AUT-644: part of `tax` charged on Altteil core values (not on `net`). */
  core_tax?: string;
};

export type InvoiceSnapshotV2Margin = {
  cost_basis: string;
  /** Einkaufspreis the margin VAT deducts (`vehicle-margin-v2`); absent on v1 documents. */
  purchase_price?: string;
  /** AUT-4240: AT swap, the part of `total_gross` that is not consideration. */
  trade_in_excess?: string;
  margin_tax: string;
  tax_rate: string;
  calculation_profile: string;
};

export type InvoiceSnapshotOrderingCustomer = {
  type: CustomerType;
  company_name: string | null;
  first_name: string;
  last_name: string;
};

export type InvoiceSnapshotV2 = {
  schema_version: typeof INVOICE_SNAPSHOT_SCHEMA_VERSION;
  document_kind: 'INVOICE';
  template_version: string;
  country_profile_version: string;
  site_id: string;
  legal_entity_id: string;
  currency: 'EUR';
  seller: InvoiceSnapshotV2Seller;
  customer: {
    type: CustomerType;
    company_name: string | null;
    first_name: string;
    last_name: string;
    email: string | null;
    phone: string | null;
    vat_id: string | null;
    address_street: string | null;
    address_city: string | null;
    address_zip: string | null;
    address_country: string | null;
    salutation?: CustomerSalutation;
    title?: string;
    title_suffix?: string;
  };
  vehicle: null | {
    make: string;
    model: string;
    year: number;
    engine_code: string | null;
    vin: string | null;
    plate: string | null;
  };
  /** Order customer (Auftraggeber), set only when the invoice is issued to a different bill-to customer. */
  ordering_customer?: InvoiceSnapshotOrderingCustomer;
  /** AUT-4588: order number and approval of the payer; absent without any. */
  payer_reference?: InvoicePayerReference;
  /** AUT-4228: claims of the lines, oldest first; absent without any. */
  warranty_claims?: InvoiceWarrantyClaim[];
  /** AUT-4285: printable custom fields per source record; absent without any. */
  custom_field_blocks?: SnapshotCustomFieldBlock[];
  /** AUT-4423: absent without a value and on older snapshots. */
  order_number?: string;
  /** AUT-4910: the customer's order number of the sales order; absent without one. */
  customer_order_number?: string;
  mileage?: number;
  first_registration_date?: string;
  date: string;
  due_date: string;
  supply_date_from: string;
  supply_date_to: string;
  payment_terms: {
    days: number;
    text: string;
  };
  items: InvoiceSnapshotV2Item[];
  tax_breakdown: InvoiceSnapshotV2TaxBucket[];
  vat_calculation?: 'PER_RATE';
  rounding_amount?: string;
  /** AUT-4354: printed documents show net unit prices instead of the discount. */
  hide_parts_discount?: true;
  margin?: InvoiceSnapshotV2Margin;
  /** AUT-3330: set for a tax-free or not taxable invoice; absent for a domestic one. */
  tax_case?: SnapshotTaxCase;
  /** AUT-3583: trade-in car taken as part payment: it lowers the amount to pay, not `total_gross`. */
  in_kind_offset?: { description: string; amount: string };
  /** AUT-4444: deposit already received; lowers the amount to pay, not `total_gross`. */
  deposit_paid?: { amount: string; received_on: string };
  /** AUT-3338: the document is a down payment invoice. */
  down_payment?: true;
  /** AUT-3338: down payments deducted by negative lines. */
  down_payments?: DeductedDownPayment[];
  branding?: InvoiceSnapshotV2Branding;
  /** AUT-4295: the frozen serialization inputs of a structured invoice; absent otherwise. */
  e_invoice?: {
    profile_code: string;
    profile_version: string;
    bundle_sha256: string;
    serializer_version: string;
    mapping_version: string;
    /** `EInvoiceFrozenFacts` of the CII writer. */
    facts: object;
  };
  total_net: string;
  total_tax: string;
  total_gross: string;
  notes: string | null;
  tax_mode: InvoiceTaxMode;
  snapshot_created_at: string;
} & Partial<DocumentSnapshotLocaleFields>;

type DecimalLike = Prisma.Decimal | number | string;

type LineAllocationInput = InvoiceBilledLineInput & {
  description: string;
  taxReason?: string | null;
  isFixedPrice?: boolean;
  isFreeOfCharge?: boolean;
  revenueGroupName: string | null;
  accountingAllocation: ResolvedAccountingAllocation;
  nonRevenue?: InvoiceItemNonRevenue | null;
  novaDetails?: unknown;
  lineKind?: InvoiceLineKind | null;
  linkedLineId?: string | null;
  refundAllocation?: ResolvedAccountingAllocation;
  references?: InvoiceLineReferences;
};

/** The invoice fields a snapshot is built from. The rest is optional: a collective invoice has no stored row yet. */
type SnapshotInvoiceInput = Pick<
  Invoice,
  | 'tax_mode'
  | 'total_gross'
  | 'global_discount_type'
  | 'global_discount_value'
  | 'global_discount_target_gross'
  | 'date'
  | 'due_date'
  | 'supply_date_from'
  | 'supply_date_to'
  | 'notes'
  | 'show_parts_discount'
> &
  Partial<Invoice> & {
    items: (Pick<InvoiceItem, 'id' | 'warranty_claim_id'> &
      Partial<InvoiceItem>)[];
    customer: Customer;
    vehicle: Vehicle | null;
  };

type BuildInvoiceSnapshotV2Input = {
  payerReference?: InvoicePayerReference | null;
  warrantyClaims?: InvoiceWarrantyClaim[];
  customFieldBlocks?: SnapshotCustomFieldBlock[];
  documentReferences?: InvoiceDocumentReferences;
  invoice: SnapshotInvoiceInput;
  seller: LegalEntity;
  siteId: string;
  legalEntityId: string;
  lineAllocations: LineAllocationInput[];
  margin?: InvoiceSnapshotV2Margin;
  taxCase?: SnapshotTaxCase;
  inKindOffset?: { description: string; amount: Prisma.Decimal };
  depositPaid?: { amount: Prisma.Decimal; receivedOn: Date };
  downPaymentDocument?: boolean;
  downPayments?: DeductedDownPayment[];
  branding?: InvoiceSnapshotV2Branding;
  orderingCustomer?: Customer | null;
  committedAt?: Date;
  documentLocale?: DisplayLanguage;
  legalTextVersion?: string | null;
  timeZone?: string;
};

const toMoney = (value: DecimalLike): Prisma.Decimal =>
  value instanceof Prisma.Decimal ? value : new Prisma.Decimal(value);

const moneyString = (value: Prisma.Decimal): string => value.toFixed(2);

const quantityString = (value: Prisma.Decimal): string => value.toFixed(3);

export const halfUpTax = (
  net: Prisma.Decimal,
  rate: Prisma.Decimal,
): Prisma.Decimal =>
  net.mul(rate).div(100).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);

export function convertGrossUnitPriceToNet(
  grossUnitPrice: Prisma.Decimal,
  taxRate: Prisma.Decimal,
): Prisma.Decimal {
  return grossUnitPrice
    .div(new Prisma.Decimal(1).add(taxRate.div(100)))
    .toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
}

export function lineNetBeforeGlobalDiscount(
  line: Pick<
    InvoiceBilledLineInput,
    | 'quantity'
    | 'unitPrice'
    | 'lineDiscountType'
    | 'lineDiscountValue'
    | 'fixedNet'
  >,
): Prisma.Decimal {
  if (line.fixedNet) return line.fixedNet;
  const grossLine = line.quantity.mul(line.unitPrice);
  if (!line.lineDiscountType || line.lineDiscountValue === null) {
    return grossLine;
  }
  if (line.lineDiscountType === DiscountType.PERCENTAGE) {
    return grossLine.sub(
      grossLine.mul(line.lineDiscountValue).div(100).toDecimalPlaces(2),
    );
  }
  return Prisma.Decimal.max(
    grossLine.sub(line.lineDiscountValue),
    new Prisma.Decimal(0),
  );
}

/** Line inputs for billed net after line and invoice-level discounts (snapshot parity). */
export type InvoiceBilledLineInput = {
  id: string;
  quantity: Prisma.Decimal;
  unitPrice: Prisma.Decimal;
  grossUnitPrice?: Prisma.Decimal | null;
  taxRate: Prisma.Decimal;
  lineDiscountType: DiscountType | null;
  lineDiscountValue: Prisma.Decimal | null;
  /** AUT-4545: agreed gross discount of a vehicle sale line; the rounding takes it instead of the net one. */
  lineDiscountGross?: Prisma.Decimal | null;
  /** AUT-644: taxable core value of an ALTTEIL_VAT line: taxed on top, not part of the net. */
  coreValueNet?: Prisma.Decimal | null;
  /** AUT-3338: a down payment deduction is not discounted. */
  discountExempt?: boolean;
  /** AUT-4537: net frozen at the handover of a delivery; replaces quantity x price less discount. */
  fixedNet?: Prisma.Decimal;
};

export type InvoiceBilledLineAmounts = {
  net: Prisma.Decimal;
  tax: Prisma.Decimal;
  gross: Prisma.Decimal;
};

export type StandardInvoiceTotals = {
  totalNet: Prisma.Decimal;
  totalTax: Prisma.Decimal;
  totalGross: Prisma.Decimal;
  roundingAmount: Prisma.Decimal;
};

/**
 * The rounding row of an invoice. With down payment deductions it is what keeps the total at the invoice's own
 * total less the money already asked for, down to 0.00 (AUT-4724).
 */
function computeInvoiceRounding(
  lines: readonly InvoiceBilledLineInput[],
  netForLine: (id: string) => Prisma.Decimal | undefined,
): Prisma.Decimal {
  const deductions = lines.filter((line) => line.discountExempt);
  // Without the gross a deduction asked for there is nothing to settle against.
  if (!deductions.length || deductions.some((line) => !line.grossUnitPrice)) {
    return computeGrossPriceRounding(lines, netForLine);
  }
  const billed = lines.filter((line) => !line.discountExempt);
  const grossOf = (subset: readonly InvoiceBilledLineInput[]) =>
    buildTaxBreakdown(
      subset.map((line) => ({
        taxRate: line.taxRate,
        net: (netForLine(line.id) ?? new Prisma.Decimal(0)).toDecimalPlaces(
          2,
          Prisma.Decimal.ROUND_HALF_UP,
        ),
        coreTax: coreTax(line.coreValueNet, line.taxRate),
      })),
    ).reduce((sum, bucket) => sum.add(bucket.gross), new Prisma.Decimal(0));
  const asked = deductions.reduce(
    (sum, line) => sum.sub(line.quantity.mul(line.grossUnitPrice!)),
    new Prisma.Decimal(0),
  );
  return grossOf(billed)
    .add(computeGrossPriceRounding(billed, netForLine))
    .sub(asked)
    .sub(grossOf(lines));
}

function computeGrossPriceRounding(
  lines: readonly InvoiceBilledLineInput[],
  netForLine: (id: string) => Prisma.Decimal | undefined,
): Prisma.Decimal {
  const grossPricedNets: Array<{
    taxRate: Prisma.Decimal;
    net: Prisma.Decimal;
  }> = [];
  let targetGross = new Prisma.Decimal(0);
  for (const line of lines) {
    const net = netForLine(line.id)?.toDecimalPlaces(
      2,
      Prisma.Decimal.ROUND_HALF_UP,
    );
    if (line.grossUnitPrice == null || !net || net.isZero()) continue;
    const gross = line.quantity
      .mul(line.grossUnitPrice)
      .toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
    const originalNet = line.quantity
      .mul(line.unitPrice)
      .toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
    const netDiscount = originalNet.sub(net);
    targetGross = targetGross.add(
      gross.sub(
        line.lineDiscountGross ??
          netDiscount.add(halfUpTax(netDiscount, line.taxRate)),
      ),
    );
    grossPricedNets.push({ taxRate: line.taxRate, net });
  }

  // Gross-priced lines contribute the rounding adjustment. VAT uses the full rate bucket.
  return buildTaxBreakdown(grossPricedNets).reduce(
    (remaining, bucket) => remaining.sub(bucket.gross),
    targetGross,
  );
}

/** VAT rounding leaves at most a few cents; a larger gap means the lines changed since the price was agreed. */
const AGREED_PRICE_TOLERANCE = new Prisma.Decimal('0.05');

/**
 * AUT-4064: what the rounding row adds so that the invoice states the agreed final price. Down payment
 * deductions are money already paid and do not count towards that price.
 */
function computeAgreedPriceRounding(
  lines: readonly InvoiceBilledLineInput[],
  netForLine: (id: string) => Prisma.Decimal | undefined,
  agreedGross: Prisma.Decimal | null | undefined,
): Prisma.Decimal {
  const none = new Prisma.Decimal(0);
  if (!agreedGross) return none;
  const billed = lines.filter((line) => !line.discountExempt);
  const gap = buildTaxBreakdown(
    billed.map((line) => ({
      taxRate: line.taxRate,
      net: (netForLine(line.id) ?? none).toDecimalPlaces(
        2,
        Prisma.Decimal.ROUND_HALF_UP,
      ),
      coreTax: coreTax(line.coreValueNet, line.taxRate),
    })),
  ).reduce(
    (rest, bucket) => rest.sub(bucket.gross),
    agreedGross.sub(computeGrossPriceRounding(billed, netForLine)),
  );
  return gap.abs().lte(AGREED_PRICE_TOLERANCE) ? gap : none;
}

/** AUT-3338: the lines of an issued snapshot that deduct a down payment. */
export function downPaymentLineIds(snapshot: unknown): Set<string> {
  const lines = (snapshot as { down_payments?: { line_id: string }[] } | null)
    ?.down_payments;
  return new Set(lines?.map((line) => line.line_id));
}

/** Per-line net, half-up tax, and gross using the same rules as `buildInvoiceSnapshotV2`. */
export function computeStandardInvoiceBilledLineAmounts(
  lines: readonly InvoiceBilledLineInput[],
  globalDiscountType: DiscountType | null,
  globalDiscountValue: Prisma.Decimal | null,
): Map<string, InvoiceBilledLineAmounts> {
  const netByLine = allocateGlobalDiscount(
    lines.map((line) => ({
      id: line.id,
      description: '',
      quantity: line.quantity,
      unitPrice: line.unitPrice,
      taxRate: line.taxRate,
      lineDiscountType: line.lineDiscountType,
      lineDiscountValue: line.lineDiscountValue,
      discountExempt: line.discountExempt,
      fixedNet: line.fixedNet,
      revenueGroupName: null,
      accountingAllocation: {
        profileCode: null,
        profileVersion: 0,
        sourceCategoryKey: '',
        sourceCategoryLabel: '',
        revenueAccount: '',
        debtorAccount: '',
        taxMode: 'STANDARD',
        taxRate: '0.00',
        taxTreatment: 'automatic',
        buKey: null,
        countryIso: 'AT',
        currency: 'EUR',
      },
    })),
    globalDiscountType,
    globalDiscountValue,
  );
  const amounts = new Map<string, InvoiceBilledLineAmounts>();
  for (const line of lines) {
    const net = netByLine.get(line.id) ?? new Prisma.Decimal(0);
    const tax = halfUpTax(net, line.taxRate).add(
      coreTax(line.coreValueNet, line.taxRate),
    );
    amounts.set(line.id, { net, tax, gross: net.add(tax) });
  }
  return amounts;
}

/** AUT-644: VAT on the core value of an ALTTEIL_VAT line. */
export function coreTax(
  coreValueNet: Prisma.Decimal | number | string | null | undefined,
  rate: Prisma.Decimal,
): Prisma.Decimal {
  return coreValueNet == null
    ? new Prisma.Decimal(0)
    : halfUpTax(new Prisma.Decimal(coreValueNet), rate);
}

function buildTaxBreakdownFromLineAmounts(
  lines: readonly InvoiceBilledLineInput[],
  amounts: Map<string, InvoiceBilledLineAmounts>,
): InvoiceSnapshotV2TaxBucket[] {
  return buildTaxBreakdown(
    lines.flatMap((line) => {
      const entry = amounts.get(line.id);
      if (!entry) return [];
      return [
        {
          taxRate: line.taxRate,
          net: entry.net.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP),
          coreTax: coreTax(line.coreValueNet, line.taxRate),
        },
      ];
    }),
  );
}

/** Per-rate VAT breakdown matching `buildInvoiceSnapshotV2` for STANDARD invoices. */
export function computeStandardInvoiceTaxBreakdown(
  lines: readonly InvoiceBilledLineInput[],
  globalDiscountType: DiscountType | null = null,
  globalDiscountValue: Prisma.Decimal | null = null,
): InvoiceSnapshotV2TaxBucket[] {
  const amounts = computeStandardInvoiceBilledLineAmounts(
    lines,
    globalDiscountType,
    globalDiscountValue,
  );
  return buildTaxBreakdownFromLineAmounts(lines, amounts);
}

/** Invoice-level net, tax, and gross matching `buildInvoiceSnapshotV2` for STANDARD invoices. */
export function computeStandardInvoiceTotals(
  lines: readonly InvoiceBilledLineInput[],
  globalDiscountType: DiscountType | null = null,
  globalDiscountValue: Prisma.Decimal | null = null,
  agreedGross: Prisma.Decimal | null = null,
): StandardInvoiceTotals {
  const amounts = computeStandardInvoiceBilledLineAmounts(
    lines,
    globalDiscountType,
    globalDiscountValue,
  );
  const breakdown = buildTaxBreakdownFromLineAmounts(lines, amounts);
  let totalNet = new Prisma.Decimal(0);
  let totalTax = new Prisma.Decimal(0);
  for (const bucket of breakdown) {
    totalNet = totalNet.add(toMoney(bucket.net));
    totalTax = totalTax.add(toMoney(bucket.tax));
  }
  const netForLine = (id: string) => amounts.get(id)?.net;
  const roundingAmount = computeInvoiceRounding(lines, netForLine).add(
    computeAgreedPriceRounding(lines, netForLine, agreedGross),
  );
  return {
    totalNet,
    totalTax,
    totalGross: totalNet.add(totalTax).add(roundingAmount),
    roundingAmount,
  };
}

function allocateGlobalDiscount(
  lines: LineAllocationInput[],
  globalDiscountType: DiscountType | null,
  globalDiscountValue: Prisma.Decimal | null,
): Map<string, Prisma.Decimal> {
  // AUT-3338: a down payment deduction is money already paid, so the invoice discount leaves it alone.
  const exempt = lines.filter((line) => line.discountExempt);
  const preDiscount = lines
    .filter((line) => !line.discountExempt)
    .map((line) => ({
      id: line.id,
      amount: lineNetBeforeGlobalDiscount(line),
    }));
  const subtotal = preDiscount.reduce(
    (sum, line) => sum.add(line.amount),
    new Prisma.Decimal(0),
  );

  const allocations = new Map<string, Prisma.Decimal>(
    exempt.map((line) => [line.id, lineNetBeforeGlobalDiscount(line)]),
  );
  if (!globalDiscountType || globalDiscountValue === null || subtotal.lte(0)) {
    for (const line of preDiscount) {
      allocations.set(line.id, line.amount);
    }
    return allocations;
  }

  const discountTotal =
    globalDiscountType === DiscountType.PERCENTAGE
      ? subtotal.mul(globalDiscountValue).div(100).toDecimalPlaces(2)
      : Prisma.Decimal.min(globalDiscountValue, subtotal);

  const fractional = preDiscount.map((line) => {
    const share = subtotal.gt(0)
      ? line.amount.div(subtotal).mul(discountTotal)
      : new Prisma.Decimal(0);
    const floored = share.toDecimalPlaces(2, Prisma.Decimal.ROUND_FLOOR);
    return {
      id: line.id,
      preDiscount: line.amount,
      floored,
      remainder: share.sub(floored),
    };
  });

  let remainingCents = discountTotal
    .sub(
      fractional.reduce(
        (sum, line) => sum.add(line.floored),
        new Prisma.Decimal(0),
      ),
    )
    .mul(100)
    .toNumber();

  const sorted = [...fractional].sort((left, right) => {
    const remainderDiff = right.remainder.comparedTo(left.remainder);
    if (remainderDiff !== 0) {
      return remainderDiff;
    }
    return left.id.localeCompare(right.id);
  });

  const discountByLine = new Map<string, Prisma.Decimal>();
  for (const line of sorted) {
    const extra =
      remainingCents > 0 ? new Prisma.Decimal('0.01') : new Prisma.Decimal(0);
    if (remainingCents > 0) {
      remainingCents -= 1;
    }
    discountByLine.set(line.id, line.floored.add(extra));
  }

  for (const line of preDiscount) {
    const discount = discountByLine.get(line.id) ?? new Prisma.Decimal(0);
    allocations.set(line.id, line.amount.sub(discount));
  }

  return allocations;
}

function buildTaxBreakdown(
  items: Array<{
    taxRate: Prisma.Decimal;
    net: Prisma.Decimal;
    coreTax?: Prisma.Decimal;
  }>,
): InvoiceSnapshotV2TaxBucket[] {
  const netByRate = new Map<string, Prisma.Decimal>();
  const coreTaxByRate = new Map<string, Prisma.Decimal>();

  for (const item of items) {
    if (item.coreTax && !item.coreTax.isZero()) {
      const key = moneyString(item.taxRate);
      coreTaxByRate.set(
        key,
        (coreTaxByRate.get(key) ?? new Prisma.Decimal(0)).add(item.coreTax),
      );
    }
    const rate = moneyString(item.taxRate);
    netByRate.set(
      rate,
      (netByRate.get(rate) ?? new Prisma.Decimal(0)).add(item.net),
    );
  }

  return [...netByRate.entries()]
    .sort(([left], [right]) => toMoney(left).comparedTo(toMoney(right)))
    .map(([rate, net]) => {
      const altteilTax = coreTaxByRate.get(rate);
      const tax = halfUpTax(net, toMoney(rate)).add(altteilTax ?? 0);
      return {
        rate,
        net: moneyString(net),
        tax: moneyString(tax),
        gross: moneyString(net.add(tax)),
        ...(altteilTax ? { core_tax: moneyString(altteilTax) } : {}),
      };
    });
}

export function buildSellerSnapshot(
  seller: LegalEntity,
): InvoiceSnapshotV2Seller {
  return {
    name: seller.name,
    country_iso: seller.country_iso,
    address_street: seller.address_street ?? '',
    address_line2: seller.address_line2 ?? null,
    address_zip: seller.address_zip ?? '',
    address_city: seller.address_city ?? '',
    tax_number: seller.tax_number ?? null,
    vat_id: seller.vat_id ?? null,
    iban: seller.iban ?? null,
    bic: seller.bic ?? null,
    bank_name: seller.bank_name ?? null,
    email: seller.email ?? null,
    phone: seller.phone ?? null,
    registration_number: seller.registration_number ?? null,
    registration_court: seller.registration_court ?? null,
    representatives: seller.representatives ?? null,
  };
}

/** AUT-3368: the document of a sale without customer data names no recipient. */
function walkInMarker({ is_walk_in }: Customer): { walk_in?: true } {
  return is_walk_in ? { walk_in: true } : {};
}

function buildCustomerSnapshot(
  customer: Customer,
): InvoiceSnapshotV2['customer'] {
  return {
    type: customer.type,
    company_name: customer.company_name ?? null,
    first_name: customer.first_name,
    last_name: customer.last_name,
    email: customer.email ?? null,
    phone: customer.phone ?? null,
    vat_id: customer.vat_id ?? null,
    address_street: customer.address_street ?? null,
    address_city: customer.address_city ?? null,
    address_zip: customer.address_zip ?? null,
    address_country: customer.address_country ?? null,
    // Only set fields are stored, so a customer without them keeps the snapshot (and its hash) as before.
    ...pickSalutationSnapshot(customer),
    ...walkInMarker(customer),
  };
}

function buildOrderingCustomerSnapshot(customer: Customer | null | undefined): {
  ordering_customer?: InvoiceSnapshotOrderingCustomer;
} {
  if (!customer) {
    return {};
  }
  return {
    ordering_customer: {
      type: customer.type,
      company_name: customer.company_name ?? null,
      first_name: customer.first_name,
      last_name: customer.last_name,
    },
  };
}

/**
 * How far rounding can put the net of a down payment and of its invoice apart: half a cent per line, and per unit
 * on a gross-priced line, whose net is rounded per unit before it is multiplied.
 */
function roundingReach(
  lines: readonly InvoiceBilledLineInput[],
): Prisma.Decimal {
  return lines
    .reduce(
      (sum, line) =>
        sum.add(
          line.grossUnitPrice ? Prisma.Decimal.max(line.quantity.abs(), 1) : 1,
        ),
      new Prisma.Decimal(0),
    )
    .mul('0.005');
}

/**
 * AUT-4724: with nothing left to pay, no net stays behind from rounding a down payment's net: the last deduction of
 * the rate takes it, so lines, VAT, rounding and totals all read 0.00. Larger amounts are a real difference and
 * stay.
 */
function withoutLeftoverCents(
  invoice: Pick<Invoice, 'tax_mode' | 'total_gross'>,
  lines: readonly InvoiceBilledLineInput[],
  netByLine: Map<string, Prisma.Decimal>,
): Map<string, Prisma.Decimal> {
  const settles =
    invoice.tax_mode !== InvoiceTaxMode.MARGIN_SCHEME &&
    lines.some((line) => line.discountExempt) &&
    invoice.total_gross.isZero();
  if (!settles) return netByLine;
  const settled = new Map(netByLine);
  // In cents per line, as the lines are frozen: 0.25 h at 89.90 is 22.48 on the invoice, not 22.475.
  const netOf = (line: InvoiceBilledLineInput) =>
    toMoney(netByLine.get(line.id) ?? 0).toDecimalPlaces(
      2,
      Prisma.Decimal.ROUND_HALF_UP,
    );
  const last = new Map(
    lines
      .filter((line) => line.discountExempt && !netOf(line).isZero())
      .map((line) => [moneyString(line.taxRate), line]),
  );
  for (const [rate, line] of last) {
    const rated = lines.filter((other) => moneyString(other.taxRate) === rate);
    const left = rated.reduce(
      (sum, other) => sum.add(netOf(other)),
      new Prisma.Decimal(0),
    );
    if (!left.isZero() && left.abs().lte(roundingReach(rated))) {
      settled.set(line.id, netOf(line).sub(left));
    }
  }
  return settled;
}

function buildSnapshotAmounts(
  invoice: Pick<
    Invoice,
    'tax_mode' | 'total_gross' | 'global_discount_target_gross'
  >,
  items: InvoiceSnapshotV2Item[],
  lineAllocations: LineAllocationInput[],
  netByLine: ReadonlyMap<string, Prisma.Decimal>,
): Pick<
  InvoiceSnapshotV2,
  | 'tax_breakdown'
  | 'vat_calculation'
  | 'rounding_amount'
  | 'total_net'
  | 'total_tax'
  | 'total_gross'
> {
  if (invoice.tax_mode === InvoiceTaxMode.MARGIN_SCHEME) {
    const gross = moneyString(toMoney(invoice.total_gross));
    return {
      tax_breakdown: [],
      total_net: gross,
      total_tax: '0.00',
      total_gross: gross,
    };
  }

  const taxBreakdown = buildTaxBreakdown(
    items.map((item) => ({
      taxRate: toMoney(item.tax_rate),
      net: toMoney(item.net),
      coreTax: coreTax(item.core_value_net, toMoney(item.tax_rate)),
    })),
  );
  const totalNet = taxBreakdown.reduce(
    (sum, bucket) => sum.add(toMoney(bucket.net)),
    new Prisma.Decimal(0),
  );
  const totalTax = taxBreakdown.reduce(
    (sum, bucket) => sum.add(toMoney(bucket.tax)),
    new Prisma.Decimal(0),
  );
  const netForLine = (id: string) => netByLine.get(id);
  const roundingAmount = computeInvoiceRounding(
    lineAllocations,
    netForLine,
  ).add(
    computeAgreedPriceRounding(
      lineAllocations,
      netForLine,
      invoice.global_discount_target_gross,
    ),
  );
  return {
    tax_breakdown: taxBreakdown,
    vat_calculation: 'PER_RATE',
    ...(!roundingAmount.isZero()
      ? { rounding_amount: moneyString(roundingAmount) }
      : {}),
    total_net: moneyString(totalNet),
    total_tax: moneyString(totalTax),
    total_gross: moneyString(totalNet.add(totalTax).add(roundingAmount)),
  };
}

function buildInKindOffsetSnapshot(
  offset: BuildInvoiceSnapshotV2Input['inKindOffset'],
): Pick<InvoiceSnapshotV2, 'in_kind_offset'> {
  return offset
    ? {
        in_kind_offset: {
          description: offset.description,
          amount: moneyString(offset.amount),
        },
      }
    : {};
}

function buildDepositPaidSnapshot(
  deposit: BuildInvoiceSnapshotV2Input['depositPaid'],
): Pick<InvoiceSnapshotV2, 'deposit_paid'> {
  return deposit
    ? {
        deposit_paid: {
          amount: moneyString(deposit.amount),
          received_on: deposit.receivedOn.toISOString().slice(0, 10),
        },
      }
    : {};
}

export const MARGIN_SCHEME_CORE_LINE_CODE = 'MARGIN_SCHEME_CORE_LINE';

/** AUT-644: margin-scheme documents never show VAT on a core or deposit. */
export function assertNoCoreLinesOnMarginScheme(
  lines: ReadonlyArray<{ lineKind?: InvoiceLineKind | null }>,
): void {
  if (
    lines.some(
      (line) => line.lineKind && CORE_VAT_LINE_KINDS.has(line.lineKind),
    )
  ) {
    throw new UnprocessableEntityException({
      code: MARGIN_SCHEME_CORE_LINE_CODE,
      message:
        'A margin-scheme invoice cannot carry core charge, deposit or Altteil VAT lines.',
    });
  }
}

/** Only set on core lines, so ordinary snapshots (and their hashes) are unchanged. */
function coreSnapshotFields(line: LineAllocationInput) {
  return {
    ...(line.lineKind && line.lineKind !== InvoiceLineKind.STANDARD
      ? { line_kind: line.lineKind }
      : {}),
    ...(line.linkedLineId ? { linked_line_id: line.linkedLineId } : {}),
    ...(line.coreValueNet != null
      ? { core_value_net: moneyString(line.coreValueNet) }
      : {}),
    ...(line.refundAllocation
      ? { refund_allocation: line.refundAllocation }
      : {}),
  };
}

/** The margin scheme or the tax case (AUT-3330) of the document; a domestic one has neither. */
function buildTaxTreatmentSnapshot(
  margin: InvoiceSnapshotV2Margin | undefined,
  taxCase: SnapshotTaxCase | undefined,
): Pick<InvoiceSnapshotV2, 'margin' | 'tax_case'> {
  return {
    ...(margin ? { margin } : {}),
    ...(taxCase ? { tax_case: taxCase } : {}),
  };
}

function buildDownPaymentSnapshot(
  input: Pick<
    BuildInvoiceSnapshotV2Input,
    'downPaymentDocument' | 'downPayments'
  >,
): Pick<InvoiceSnapshotV2, 'down_payment' | 'down_payments'> {
  return {
    ...(input.downPaymentDocument ? { down_payment: true as const } : {}),
    ...(input.downPayments ? { down_payments: input.downPayments } : {}),
  };
}

/** Only set on lines the invoice discount reduced, so other snapshots (and their hashes) are unchanged. */
function invoiceDiscountFields(
  line: LineAllocationInput,
  net: Prisma.Decimal,
  isMarginScheme: boolean,
): Pick<InvoiceSnapshotV2Item, 'net_before_invoice_discount'> {
  const before = moneyString(lineNetBeforeGlobalDiscount(line));
  return isMarginScheme || before === moneyString(net)
    ? {}
    : { net_before_invoice_discount: before };
}

export function buildInvoiceSnapshotV2(
  input: BuildInvoiceSnapshotV2Input,
): InvoiceSnapshotV2 {
  const {
    invoice,
    seller,
    siteId,
    legalEntityId,
    lineAllocations,
    margin,
    branding,
  } = input;
  const isMarginScheme = invoice.tax_mode === InvoiceTaxMode.MARGIN_SCHEME;
  if (isMarginScheme) {
    assertMarginSchemeSellerCountrySupported(seller.country_iso);
    assertNoCoreLinesOnMarginScheme(lineAllocations);
  }
  const committedAt = input.committedAt ?? new Date();
  const deductions = new Set(input.downPayments?.map((part) => part.line_id));
  const discountable = lineAllocations.map((line) => ({
    ...line,
    discountExempt: deductions.has(line.id),
  }));
  const allocated = allocateGlobalDiscount(
    discountable,
    invoice.global_discount_type,
    invoice.global_discount_value,
  );
  const netByLine = withoutLeftoverCents(invoice, discountable, allocated);

  const lineClaim = snapshotLineClaims(invoice.items, input.warrantyClaims);
  const snapshotItems: InvoiceSnapshotV2Item[] = lineAllocations.map(
    (line, index) => {
      const net = netByLine.get(line.id) ?? new Prisma.Decimal(0);

      const tax = isMarginScheme
        ? new Prisma.Decimal(0)
        : halfUpTax(net, line.taxRate).add(
            coreTax(line.coreValueNet, line.taxRate),
          );
      const gross = net.add(tax);
      return {
        id: line.id,
        ...(line.taxReason ? { tax_reason: line.taxReason } : {}),
        ...(line.isFixedPrice ? { is_fixed_price: true } : {}),
        ...(line.isFreeOfCharge ? { is_free_of_charge: true } : {}),
        position: index,
        description: line.description,
        quantity: quantityString(line.quantity),
        unit_price: moneyString(line.unitPrice),
        tax_rate: moneyString(line.taxRate),
        line_discount_type: line.lineDiscountType,
        line_discount_value:
          line.lineDiscountValue === null
            ? null
            : moneyString(line.lineDiscountValue),
        net: moneyString(net),
        tax: moneyString(tax),
        gross: moneyString(gross),
        // Against the net before settling: a settled cent is not an invoice discount.
        ...invoiceDiscountFields(
          line,
          allocated.get(line.id) ?? net,
          isMarginScheme,
        ),
        revenue_group_name: line.revenueGroupName,
        accounting_allocation: line.accountingAllocation,
        ...(line.nonRevenue ? { non_revenue: line.nonRevenue } : {}),
        ...(line.novaDetails
          ? { nova_details: line.novaDetails as NovaDetails }
          : {}),
        ...coreSnapshotFields(line),
        ...line.references,
        ...lineClaim(line.id),
      };
    },
  );

  const supplyFrom = invoice.supply_date_from ?? invoice.date;
  const supplyTo = invoice.supply_date_to ?? supplyFrom;
  const paymentDays = resolveInvoicePaymentTermsDays(invoice.customer, seller);
  const timeZone = input.timeZone ?? DEFAULT_INVOICE_TIME_ZONE;

  const documentLocale = input.documentLocale ?? DEFAULT_DISPLAY_LANGUAGE;
  return {
    ...buildDocumentSnapshotLocaleFields(
      documentLocale,
      input.legalTextVersion,
    ),
    schema_version: INVOICE_SNAPSHOT_SCHEMA_VERSION,
    document_kind: 'INVOICE',
    template_version: branding
      ? INVOICE_BRANDED_TEMPLATE_VERSION
      : INVOICE_SNAPSHOT_TEMPLATE_VERSION,
    country_profile_version: INVOICE_SNAPSHOT_COUNTRY_PROFILE_VERSION,
    site_id: siteId,
    legal_entity_id: legalEntityId,
    currency: 'EUR',
    seller: buildSellerSnapshot(seller),
    customer: buildCustomerSnapshot(invoice.customer),
    vehicle: invoice.vehicle
      ? {
          make: invoice.vehicle.make,
          model: invoice.vehicle.model,
          year: invoice.vehicle.year,
          engine_code: invoice.vehicle.engine_code ?? null,
          vin: invoice.vehicle.vin ?? null,
          plate: invoice.vehicle.plate ?? null,
        }
      : null,
    ...buildOrderingCustomerSnapshot(input.orderingCustomer),
    ...payerReferenceSnapshot(input.payerReference),
    ...warrantyClaimsSnapshot(input.warrantyClaims),
    ...customFieldBlocksSnapshot(input.customFieldBlocks),
    ...input.documentReferences,
    date: calendarDateInTimeZone(invoice.date, timeZone),
    due_date: calendarDateInTimeZone(invoice.due_date, timeZone),
    supply_date_from: calendarDateInTimeZone(supplyFrom, timeZone),
    supply_date_to: calendarDateInTimeZone(supplyTo, timeZone),
    payment_terms: {
      days: paymentDays,
      text: resolveInvoicePaymentTermsText(
        invoice.customer,
        seller,
        paymentDays,
        documentLocale,
      ),
    },
    items: snapshotItems,
    ...buildSnapshotAmounts(invoice, snapshotItems, discountable, netByLine),
    ...buildTaxTreatmentSnapshot(margin, input.taxCase),
    ...buildInKindOffsetSnapshot(input.inKindOffset),
    ...buildDepositPaidSnapshot(input.depositPaid),
    ...buildDownPaymentSnapshot(input),
    notes: invoice.notes ?? null,
    tax_mode: invoice.tax_mode,
    snapshot_created_at: committedAt.toISOString(),
    ...(branding ? { branding } : {}),
    ...(invoice.show_parts_discount === false
      ? { hide_parts_discount: true as const }
      : {}),
  };
}
