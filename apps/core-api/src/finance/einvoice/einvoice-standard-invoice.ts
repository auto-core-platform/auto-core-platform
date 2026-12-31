/**
 * Projects the frozen facts of a STANDARD invoice onto the public facts of an e-invoice (ADR-0054 §3
 * and §5). Pure and allowlisted: every field is copied by name, so notes, custom fields, accounting
 * allocations and margin data have no way into the XML. Amounts are never computed here, only
 * compared with what core computes from the same lines.
 */
import { type DiscountType, InvoiceTaxMode, Prisma } from '@prisma/client';
import {
  DEFAULT_DISPLAY_LANGUAGE,
  type DisplayLanguage,
} from '../../common/i18n/display-language.js';
import {
  E_INVOICE_ADDRESS_SCHEMES,
  missingSellerFields,
} from '../../e-invoice/e-invoice-seller.js';
import {
  computeStandardInvoiceBilledLineAmounts,
  computeStandardInvoiceTaxBreakdown,
  computeStandardInvoiceTotals,
  type InvoiceBilledLineInput,
  type InvoiceSnapshotV2Item,
} from '../../invoices/invoice-snapshot-v2.js';
import type {
  InvoiceSnapshotV3Delivery,
  IssuedInvoiceSnapshot,
} from '../../invoices/invoice-snapshot-v3.js';
import { EInvoiceMappingError } from './einvoice-mapping.error.js';
import type { EInvoiceProfile } from './einvoice-profile.registry.js';
import {
  type EInvoiceQuantity,
  type EInvoiceSourceUnit,
  resolveEInvoiceQuantity,
} from './einvoice-units.js';

/** Approved German tax cases: the two taxed rates. Every 0 % case needs its own approval. */
const APPROVED_DE_RATES: readonly string[] = ['19.00', '7.00'];

export const isEInvoiceTaxRate = (rate: string): boolean =>
  APPROVED_DE_RATES.includes(rate);

/** Without the global flag, because `test()` on a global pattern keeps its position. */
export const INVALID_XML_CHARACTER =
  /[^\t\n\r\u{20}-\u{D7FF}\u{E000}-\u{FFFD}\u{10000}-\u{10FFFF}]/u;

const INVALID_XML_CHARACTERS = new RegExp(INVALID_XML_CHARACTER.source, 'gu');

/** The words before the number of a delivery note (BT-127). */
const DELIVERY_NOTE: Record<DisplayLanguage, string> = {
  de: 'Lieferschein',
  en: 'Delivery note',
};

/** What an e-invoice needs beyond the invoice snapshot, resolved and frozen by the caller. */
export type EInvoiceFrozenFacts = {
  seller: {
    contactName: string | null;
    electronicAddress: string | null;
    electronicAddressScheme: string | null;
    paymentMeansCode: string | null;
  };
  buyer: {
    electronicAddress: string | null;
    electronicAddressScheme: string | null;
  };
  buyerReference: string | null;
  purchaseOrderReference: string | null;
  /** By snapshot line ID. */
  lineUnits: Readonly<Record<string, EInvoiceSourceUnit>>;
  /** Entered gross prices and the invoice discount, which core needs to recompute the totals. */
  grossUnitPrices: Readonly<Record<string, string>>;
  /** AUT-4545: agreed gross line discounts by snapshot line ID; only vehicle sales have them. */
  lineDiscountGross?: Readonly<Record<string, string>>;
  globalDiscount: {
    type: DiscountType;
    value: string;
  } | null;
  /** AUT-4064: agreed final price, with or without a discount; absent without one. */
  targetGross?: string;
};

export type EInvoiceAddress = {
  street: string;
  line2: string | null;
  zip: string;
  city: string;
  country: string;
};

export type EInvoiceEndpoint = { id: string; scheme: string };

export type EInvoiceParty = {
  name: string;
  address: EInvoiceAddress;
  vatId: string | null;
  taxNumber: string | null;
  endpoint: EInvoiceEndpoint | null;
  contact: {
    name: string;
    phone: string | null;
    email: string | null;
  } | null;
};

export type EInvoiceLine = EInvoiceQuantity & {
  /** BT-126 */
  id: string;
  sourceLineId: string;
  name: string;
  unitPrice: string;
  allowance: string;
  net: string;
  taxRate: string;
  /** BG-26, start and end: the day of the line's delivery; null outside a collective invoice. */
  supplyDate: string | null;
  /** BT-127: the line's delivery note; null outside a collective invoice. */
  note: string | null;
};

export type EInvoiceDocument = {
  /** BG-3: the invoice a credit note corrects (381); null for an invoice (380). */
  correction: { number: string; date: string } | null;
  number: string;
  issueDate: string;
  supplyFrom: string;
  supplyTo: string;
  dueDate: string;
  paymentTerms: string;
  currency: 'EUR';
  buyerReference: string | null;
  purchaseOrderReference: string | null;
  seller: EInvoiceParty;
  buyer: EInvoiceParty;
  payment: { meansCode: string; iban: string | null; bic: string | null };
  lines: EInvoiceLine[];
  taxes: { rate: string; net: string; tax: string }[];
  totals: {
    net: string;
    tax: string;
    grand: string;
    rounding: string | null;
    due: string;
  };
};

/** The frozen snapshot of an invoice or of a credit note. */
export type EInvoiceSnapshot = Omit<
  IssuedInvoiceSnapshot,
  'document_kind' | 'items'
> & {
  document_kind: 'INVOICE' | 'CREDIT_NOTE';
  items: (InvoiceSnapshotV2Item & { delivery_id?: string })[];
  /** Collective invoice and its structured credit note only. */
  deliveries?: InvoiceSnapshotV3Delivery[];
};

export type EInvoiceStandardInvoiceInput = {
  profile: EInvoiceProfile;
  invoiceNumber: string;
  snapshot: EInvoiceSnapshot;
  facts: EInvoiceFrozenFacts;
};

const text = (value: string | null | undefined) => value?.trim() || null;

export function assertTaxCase({
  snapshot,
}: Pick<EInvoiceStandardInvoiceInput, 'snapshot'>): void {
  // AUT-3583: a trade-in lowers the amount due, and its e-invoice mapping is not approved.
  if (snapshot.in_kind_offset) {
    throw new EInvoiceMappingError(
      'UNSUPPORTED_PAYMENT',
      'A trade-in taken as part payment cannot be written yet.',
    );
  }
  // AUT-4444: the same holds for a deposit already received.
  if (snapshot.deposit_paid) {
    throw new EInvoiceMappingError(
      'UNSUPPORTED_PAYMENT',
      'A deposit already received cannot be written yet.',
    );
  }
  if (
    snapshot.tax_mode === InvoiceTaxMode.MARGIN_SCHEME ||
    snapshot.margin !== undefined
  ) {
    throw new EInvoiceMappingError(
      'MARGIN_SCHEME',
      'Margin scheme invoices cannot be issued as e-invoices.',
    );
  }
  const unsupported =
    snapshot.tax_mode !== InvoiceTaxMode.STANDARD ||
    snapshot.currency !== 'EUR' ||
    snapshot.seller.country_iso !== 'DE' ||
    snapshot.items.some(
      (item) =>
        !isEInvoiceTaxRate(item.tax_rate) || item.tax_reason !== undefined,
    );
  if (unsupported) {
    throw new EInvoiceMappingError(
      'UNSUPPORTED_TAX_CASE',
      'Only German invoices taxed at 19 % or 7 % are approved.',
    );
  }
}

const billedLine = (
  item: InvoiceSnapshotV2Item,
  grossUnitPrice: string | undefined,
  discountGross: string | undefined,
): InvoiceBilledLineInput => ({
  id: item.id,
  quantity: new Prisma.Decimal(item.quantity),
  unitPrice: new Prisma.Decimal(item.unit_price),
  grossUnitPrice: grossUnitPrice ? new Prisma.Decimal(grossUnitPrice) : null,
  taxRate: new Prisma.Decimal(item.tax_rate),
  lineDiscountType: item.line_discount_type as DiscountType | null,
  lineDiscountValue:
    item.line_discount_value === null
      ? null
      : new Prisma.Decimal(item.line_discount_value),
  lineDiscountGross: discountGross ? new Prisma.Decimal(discountGross) : null,
  coreValueNet: item.core_value_net
    ? new Prisma.Decimal(item.core_value_net)
    : null,
});

export function mismatch(what: string): never {
  throw new EInvoiceMappingError(
    'AMOUNT_MISMATCH',
    `The frozen ${what} differs from the core calculation.`,
  );
}

type CoreInput = [
  lines: InvoiceBilledLineInput[],
  discountType: DiscountType | null,
  discountValue: Prisma.Decimal | null,
  agreedGross: Prisma.Decimal | null,
];

function assertLinesMatch(snapshot: EInvoiceSnapshot, core: CoreInput): void {
  const amounts = computeStandardInvoiceBilledLineAmounts(
    core[0],
    core[1],
    core[2],
  );
  for (const item of snapshot.items) {
    if (amounts.get(item.id)?.net.toFixed(2) !== item.net) {
      mismatch(`net of line ${item.id}`);
    }
  }
}

function assertBucketsMatch(
  { tax_breakdown }: EInvoiceSnapshot,
  core: CoreInput,
): void {
  const key = (bucket: { rate: string; net: string; tax: string }) =>
    `${bucket.rate}/${bucket.net}/${bucket.tax}`;
  const expected = computeStandardInvoiceTaxBreakdown(
    core[0],
    core[1],
    core[2],
  ).map(key);
  if (expected.join() !== tax_breakdown.map(key).join()) {
    mismatch('VAT breakdown');
  }
}

function assertTotalsMatch(snapshot: EInvoiceSnapshot, core: CoreInput): void {
  const totals = computeStandardInvoiceTotals(...core);
  const rounding = new Prisma.Decimal(snapshot.rounding_amount ?? 0);
  if (totals.totalNet.toFixed(2) !== snapshot.total_net) mismatch('net total');
  if (totals.totalTax.toFixed(2) !== snapshot.total_tax) mismatch('VAT total');
  if (!totals.roundingAmount.equals(rounding)) mismatch('rounding amount');
  if (totals.totalGross.toFixed(2) !== snapshot.total_gross) {
    mismatch('gross total');
  }
}

/** Line nets, VAT buckets and totals must equal core's own result to the cent. */
function reconcileWithCore({
  snapshot,
  facts,
}: EInvoiceStandardInvoiceInput): void {
  const discount = facts.globalDiscount;
  const core: CoreInput = [
    snapshot.items.map((item) => ({
      ...billedLine(
        item,
        facts.grossUnitPrices[item.id],
        facts.lineDiscountGross?.[item.id],
      ),
      // Frozen at the handover of the delivery, so it can differ from price times quantity.
      ...(snapshot.deliveries
        ? { fixedNet: new Prisma.Decimal(item.net) }
        : {}),
    })),
    discount?.type ?? null,
    discount ? new Prisma.Decimal(discount.value) : null,
    facts.targetGross ? new Prisma.Decimal(facts.targetGross) : null,
  ];
  assertLinesMatch(snapshot, core);
  assertBucketsMatch(snapshot, core);
  assertTotalsMatch(snapshot, core);
}

const address = (party: {
  address_street: string | null;
  address_line2?: string | null;
  address_zip: string | null;
  address_city: string | null;
  country: string | null;
}): EInvoiceAddress => ({
  street: text(party.address_street) ?? '',
  line2: text(party.address_line2),
  zip: text(party.address_zip) ?? '',
  city: text(party.address_city) ?? '',
  country: text(party.country) ?? '',
});

function endpoint(
  id: string | null,
  scheme: string | null,
): EInvoiceEndpoint | null {
  const address = text(id);
  if (!address) return null;
  const known = E_INVOICE_ADDRESS_SCHEMES as readonly string[];
  if (!scheme || !known.includes(scheme)) {
    throw new EInvoiceMappingError(
      'MISSING_FACTS',
      'An electronic address has no supported scheme.',
    );
  }
  return { id: address, scheme };
}

function sellerParty({
  snapshot: { seller },
  facts,
}: EInvoiceStandardInvoiceInput): EInvoiceParty {
  const contactName = text(facts.seller.contactName);
  return {
    name: seller.name,
    address: address({ ...seller, country: seller.country_iso }),
    vatId: text(seller.vat_id),
    taxNumber: text(seller.tax_number),
    endpoint: endpoint(
      facts.seller.electronicAddress,
      facts.seller.electronicAddressScheme,
    ),
    contact: contactName
      ? {
          name: contactName,
          phone: text(seller.phone),
          email: text(seller.email),
        }
      : null,
  };
}

export function buyerParty({
  snapshot: { customer },
  facts,
}: EInvoiceStandardInvoiceInput): EInvoiceParty {
  const name =
    customer.type === 'COMPANY'
      ? text(customer.company_name)
      : text(`${customer.first_name} ${customer.last_name}`);
  return {
    name: name ?? '',
    address: address({ ...customer, country: customer.address_country }),
    vatId: text(customer.vat_id),
    taxNumber: null,
    endpoint: endpoint(
      facts.buyer.electronicAddress,
      facts.buyer.electronicAddressScheme,
    ),
    contact: null,
  };
}

function missingBuyerFacts(
  buyer: EInvoiceParty,
  buyerReference: string | null,
  appliesBrDe: boolean,
): string[] {
  const { street, zip, city, country } = buyer.address;
  const checks: [field: string, present: unknown][] = [
    ['buyer.name', buyer.name],
    [
      'buyer.address',
      [street, zip, city].every(Boolean) && /^[A-Z]{2}$/.test(country),
    ],
    ['buyer.electronic_address', !appliesBrDe || buyer.endpoint],
    ['buyer_reference', !appliesBrDe || buyerReference],
  ];
  return checks.filter(([, present]) => !present).map(([field]) => field);
}

export function assertComplete(
  { profile, invoiceNumber, snapshot, facts }: EInvoiceStandardInvoiceInput,
  buyer: EInvoiceParty,
): void {
  const { seller } = snapshot;
  const missing = [
    ...(text(invoiceNumber) ? [] : ['invoice_number']),
    ...missingSellerFields(
      {
        ...seller,
        seller_contact_name: facts.seller.contactName,
        electronic_address: facts.seller.electronicAddress,
        electronic_address_scheme: facts.seller.electronicAddressScheme,
        payment_means_code: facts.seller.paymentMeansCode,
      },
      [profile.profileCode],
    ).map((field) => `seller.${field}`),
    ...missingBuyerFacts(
      buyer,
      text(facts.buyerReference),
      profile.appliesBrDe,
    ),
  ];
  if (missing.length > 0) {
    throw new EInvoiceMappingError(
      'MISSING_FACTS',
      `Facts for ${profile.profileCode} are missing: ${missing.join(', ')}.`,
      missing,
    );
  }
}

type LineSupply = Pick<EInvoiceLine, 'supplyDate' | 'note'>;
type BilledLine = Omit<EInvoiceLine, keyof LineSupply>;

/** The delivery of each line; every line of a collective invoice must have one. */
function supplyLookup({
  deliveries,
  document_locale,
}: EInvoiceSnapshot): (item: EInvoiceSnapshot['items'][number]) => LineSupply {
  if (!deliveries) return () => ({ supplyDate: null, note: null });
  const byId = new Map(deliveries.map((delivery) => [delivery.id, delivery]));
  const label = DELIVERY_NOTE[document_locale ?? DEFAULT_DISPLAY_LANGUAGE];
  return (item) => {
    const delivery = byId.get(item.delivery_id ?? '');
    if (!delivery) {
      throw new EInvoiceMappingError(
        'MISSING_FACTS',
        `Line ${item.id} has no delivery.`,
      );
    }
    return { supplyDate: delivery.date, note: `${label} ${delivery.number}` };
  };
}

/** Nobody can correct the text of a delivery, so it loses what XML cannot carry, as in the PDF. */
const withPrintableName = (entry: BilledLine): BilledLine => ({
  ...entry,
  name: entry.name.replace(INVALID_XML_CHARACTERS, ''),
});

function line(
  item: InvoiceSnapshotV2Item,
  index: number,
  facts: EInvoiceFrozenFacts,
): BilledLine {
  const count = new Prisma.Decimal(item.quantity);
  // Line and invoice discounts together are the line allowance; core has confirmed the net.
  const allowance = count
    .mul(item.unit_price)
    .toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP)
    .sub(item.net);
  // EN16931 BR-27: the price is never negative; a deduction line carries the minus on the quantity.
  const price = new Prisma.Decimal(item.unit_price);
  const signed = price.isNegative() ? count.neg() : count;
  return {
    ...resolveEInvoiceQuantity(signed, facts.lineUnits[item.id], item.id),
    id: String(index + 1),
    sourceLineId: item.id,
    name: item.description,
    unitPrice: price.isNegative() ? price.neg().toFixed(2) : item.unit_price,
    allowance: allowance.toFixed(2),
    net: item.net,
    taxRate: item.tax_rate,
  };
}

/**
 * AUT-644: VAT on an old part (UStAE 10.5 Abs. 3) is written as the value taxed at the line's rate plus the
 * same amount as a negative line without tax (category Z), so the net stays and only the VAT remains.
 */
function coreValueLines(item: InvoiceSnapshotV2Item): BilledLine[] {
  const value = new Prisma.Decimal(item.core_value_net!).abs().toFixed(2);
  const half = (count: 1 | -1, taxRate: string): BilledLine => ({
    ...resolveEInvoiceQuantity(
      new Prisma.Decimal(count),
      { unit: 'c62' },
      item.id,
    ),
    id: '',
    sourceLineId: item.id,
    name: item.description,
    unitPrice: value,
    allowance: '0.00',
    net: new Prisma.Decimal(value).mul(count).toFixed(2),
    taxRate,
  });
  return [half(1, item.tax_rate), half(-1, '0.00')];
}

function documentLines({
  snapshot,
  facts,
}: EInvoiceStandardInvoiceInput): EInvoiceLine[] {
  const supplyOf = supplyLookup(snapshot);
  return snapshot.items
    .flatMap((item, index) => {
      const billed = item.core_value_net
        ? coreValueLines(item)
        : [line(item, index, facts)];
      const named = snapshot.deliveries
        ? billed.map(withPrintableName)
        : billed;
      const supply = supplyOf(item);
      return named.map((entry) => ({ ...entry, ...supply }));
    })
    .map((entry, index) => ({ ...entry, id: String(index + 1) }));
}

/** The VAT buckets as the lines above add up: the old part's value joins its rate and leaves at 0 %. */
function documentTaxes({
  items,
  tax_breakdown,
}: EInvoiceSnapshot): EInvoiceDocument['taxes'] {
  const coreValue = (rate?: string) =>
    items
      .filter((item) => !rate || item.tax_rate === rate)
      .reduce(
        (sum, item) =>
          sum.add(new Prisma.Decimal(item.core_value_net ?? 0).abs()),
        new Prisma.Decimal(0),
      );
  const taxes = tax_breakdown.map(({ rate, net, tax }) => ({
    rate,
    net: new Prisma.Decimal(net).add(coreValue(rate)).toFixed(2),
    tax,
  }));
  const total = coreValue();
  return total.isZero()
    ? taxes
    : [...taxes, { rate: '0.00', net: total.neg().toFixed(2), tax: '0.00' }];
}

/** The public facts of a document whose amounts the caller has already confirmed. */
export function projectDocument(
  input: EInvoiceStandardInvoiceInput,
  buyer: EInvoiceParty,
): EInvoiceDocument {
  const { invoiceNumber, snapshot, facts } = input;
  const meansCode = facts.seller.paymentMeansCode ?? '';
  // 10 is cash: it pays into no account.
  const transfer = meansCode !== '10';
  const rounding = new Prisma.Decimal(snapshot.rounding_amount ?? 0);
  return {
    correction: null,
    number: invoiceNumber,
    issueDate: snapshot.date,
    supplyFrom: snapshot.supply_date_from,
    supplyTo: snapshot.supply_date_to,
    dueDate: snapshot.due_date,
    paymentTerms: snapshot.payment_terms.text,
    currency: 'EUR',
    buyerReference: text(facts.buyerReference),
    purchaseOrderReference: text(facts.purchaseOrderReference),
    seller: sellerParty(input),
    buyer,
    payment: {
      meansCode,
      iban: transfer
        ? (text(snapshot.seller.iban)?.replace(/\s/g, '') ?? null)
        : null,
      bic: transfer ? text(snapshot.seller.bic) : null,
    },
    lines: documentLines(input),
    taxes: documentTaxes(snapshot),
    totals: {
      net: snapshot.total_net,
      tax: snapshot.total_tax,
      grand: new Prisma.Decimal(snapshot.total_gross).sub(rounding).toFixed(2),
      rounding: rounding.isZero() ? null : rounding.toFixed(2),
      due: snapshot.total_gross,
    },
  };
}

export function projectStandardInvoice(
  input: EInvoiceStandardInvoiceInput,
): EInvoiceDocument {
  assertTaxCase(input);
  const buyer = buyerParty(input);
  assertComplete(input, buyer);
  reconcileWithCore(input);
  return projectDocument(input, buyer);
}
