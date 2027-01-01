/**
 * Invoices and credit notes (schema 1 to 3) as Typst blocks. Built only from the frozen
 * snapshot and its frozen logo, so an issued document never follows live master data.
 */
import { Prisma } from '@prisma/client';
import { findCountryPack } from '../common/country-pack/country-pack.registry.js';
import {
  isoDay,
  letterheadBranding,
  plainBranding,
  type TypstBlock,
  type TypstDocument,
  type TypstField,
} from '../pdf-typst/typst-document.js';
import { formatVehicleHeading } from '../vehicle/vehicle-incomplete.util.js';
import { formatAddressCountry } from './format-address-country.js';
import {
  resolveInvoicePdfCopy,
  type InvoicePdfCopy,
} from './invoice-pdf-copy.js';
import { createInvoicePdfDateFormatter } from './invoice-pdf-date-format.helpers.js';
import {
  createRenderInputUnavailableError,
  resolveInvoiceLogoDataUrl,
} from './invoice-pdf-render-inputs.helpers.js';
import {
  buildCustomerName,
  buildOrderingCustomerName,
  createInvoicePdfNumberFormatter,
  isCreditNoteSnapshot,
  isDachRechnungSnapshot,
  type FormatDate,
} from './invoice-pdf.content.js';
import { deliveriesTable } from './invoice-pdf.deliveries.js';
import {
  rowsByWarrantyClaim,
  warrantyClaimRows,
} from './invoice-pdf.warranty-claims.js';
import {
  amountDueAfterOffset,
  type InvoiceSnapshot,
} from './invoice-snapshot.js';
import { resolveMarginSchemeLegalNote } from './margin-scheme-legal-notes.js';
import { INVOICE_BRANDED_TEMPLATE_VERSION } from './invoice-snapshot-v2.js';

export type InvoiceDocumentOptions = {
  tenantId: string;
  logoPng?: Buffer;
  /** Drafts only: printed across every page. */
  watermark?: string;
};

type Parts = {
  snapshot: InvoiceSnapshot;
  copy: InvoicePdfCopy;
  number: string;
  formatDate: FormatDate;
  numbers: ReturnType<typeof createInvoicePdfNumberFormatter>;
};

const field = (label: string, value: string): TypstField => ({
  label: `${label}:`,
  value,
});

const textLines = (lines: (string | null | undefined)[]): TypstBlock[] => {
  const present = lines.filter((line): line is string => Boolean(line));
  return present.length ? [{ type: 'text', text: present.join('\n') }] : [];
};

const day = (parts: Parts, value: string) =>
  parts.formatDate(`${value}T00:00:00.000Z`);

function titleBlock({ snapshot, copy, number }: Parts): TypstBlock {
  const original = isCreditNoteSnapshot(snapshot)
    ? snapshot.original_document?.number
    : undefined;
  const aside = original
    ? `${number} · ${copy.t('invoice.creditAgainst', { number: original })}`
    : number;
  return { type: 'title', text: copy.title, aside };
}

function originalReferenceBlocks(parts: Parts): TypstBlock[] {
  const { snapshot, copy } = parts;
  const original = snapshot.original_document;
  if (!isCreditNoteSnapshot(snapshot) || !original) return [];
  // A "Storno der Gutschrift" also names the credit note it reverses (AUT-2954).
  const reversed = snapshot.reversed_credit_note;
  return [
    {
      type: 'box',
      blocks: [
        { type: 'section', text: copy.t('invoice.creditReferenceTitle') },
        {
          type: 'fields',
          rows: [
            ...(reversed
              ? [
                  field(
                    copy.t('invoice.reversedCreditNoteLabel'),
                    `${reversed.number} (${day(parts, reversed.date)})`,
                  ),
                ]
              : []),
            field(copy.t('invoice.originalNumberLabel'), original.number),
            field(
              copy.t('invoice.originalDateLabel'),
              day(parts, original.date),
            ),
            field(copy.t('invoice.originalReasonLabel'), original.reason),
          ],
        },
      ],
    },
    { type: 'gap', mm: 3 },
  ];
}

type Seller = NonNullable<InvoiceSnapshot['seller']>;

const labelled = (label: string, value: string | null | undefined) =>
  value ? `${label}: ${value}` : null;

function sellerContactLines(seller: Seller) {
  const vatLabel =
    findCountryPack(seller.country_iso)?.vatIdLabel ?? 'USt-IdNr.';
  return [
    seller.address_street,
    seller.address_line2,
    [seller.address_zip, seller.address_city].filter(Boolean).join(' '),
    labelled(vatLabel, seller.vat_id),
    labelled('Steuernummer', seller.tax_number),
  ];
}

/** AT calls it Firmenbuch, DE Handelsregister (AUT-3417). */
function sellerRegistrationLines(seller: Seller, t: InvoicePdfCopy['t']) {
  if (!seller.registration_number) return [];
  const country = seller.country_iso === 'DE' ? 'De' : 'At';
  return [
    labelled(
      t(`invoice.registrationCourt${country}`),
      seller.registration_court,
    ),
    labelled(
      t(`invoice.registrationNumber${country}`),
      seller.registration_number,
    ),
  ];
}

function sellerCorporateLines(seller: Seller, t: InvoicePdfCopy['t']) {
  return [
    seller.bank_name,
    labelled('IBAN', seller.iban),
    labelled('BIC', seller.bic),
    ...sellerRegistrationLines(seller, t),
    seller.representatives,
    seller.email,
    seller.phone,
  ];
}

function sellerBlocks({ snapshot, copy }: Parts): TypstBlock[] {
  const seller = snapshot.seller;
  if (!isDachRechnungSnapshot(snapshot) || !seller) return [];
  return [
    { type: 'text', text: seller.name, style: 'strong' },
    ...textLines([
      ...sellerContactLines(seller),
      ...sellerCorporateLines(seller, copy.t),
    ]),
  ];
}

function recipientBlocks({ snapshot, copy }: Parts): TypstBlock[] {
  const { customer, ordering_customer: ordering } = snapshot;
  if (customer.walk_in) return [];
  const vat = customer.vat_id ? `${copy.vatIdLabel}: ${customer.vat_id}` : null;
  return [
    { type: 'section', text: copy.t('invoice.recipientLabel') },
    {
      type: 'text',
      text: buildCustomerName(snapshot, copy.locale),
      style: 'strong',
    },
    ...textLines([
      customer.address_street,
      [customer.address_zip, customer.address_city].filter(Boolean).join(' '),
      formatAddressCountry(
        customer.address_country,
        snapshot.seller?.country_iso,
        copy.locale,
      ),
      vat,
      ordering &&
        `${copy.t('invoice.orderedByLabel')}: ${buildOrderingCustomerName(ordering)}`,
    ]),
  ];
}

function supplyRows(parts: Parts): TypstField[] {
  const { snapshot, copy } = parts;
  const from = snapshot.supply_date_from;
  if (!from) return [];
  const to = snapshot.supply_date_to ?? from;
  return to === from
    ? [field(copy.t('invoice.supplyDateLabel'), day(parts, from))]
    : [
        field(
          copy.t('invoice.supplyPeriodLabel'),
          `${day(parts, from)} – ${day(parts, to)}`,
        ),
      ];
}

function orderNumberRows({ snapshot, copy }: Parts): TypstField[] {
  const { order_number: order, customer_order_number: customerOrder } =
    snapshot;
  return [
    ...(order ? [field(copy.t('invoice.orderNumberLabel'), order)] : []),
    ...(customerOrder
      ? [field(copy.t('invoice.customerOrderNumberLabel'), customerOrder)]
      : []),
  ];
}

/** AUT-4588: without these numbers many payers send the invoice back. */
function payerReferenceRows(parts: Parts): TypstField[] {
  const { snapshot, copy } = parts;
  const reference = snapshot.payer_reference;
  if (!reference) return [];
  const approval = [
    reference.approval_number,
    reference.approval_date && day(parts, reference.approval_date),
    reference.approval_name,
  ]
    .filter(Boolean)
    .join(' · ');
  return [
    ...(reference.order_number
      ? [field(copy.t('invoice.payerOrderNumberLabel'), reference.order_number)]
      : []),
    ...(approval
      ? [field(copy.t('invoice.payerApprovalLabel'), approval)]
      : []),
  ];
}

function metaBlock(parts: Parts): TypstBlock {
  const { snapshot, copy, number, formatDate } = parts;
  const credit = isCreditNoteSnapshot(snapshot);
  const terms = credit ? undefined : snapshot.payment_terms?.text;
  return {
    type: 'fields',
    align: 'right',
    rows: [
      field(
        copy.t(
          credit ? 'invoice.creditNumberLabel' : 'invoice.invoiceNumberLabel',
        ),
        number,
      ),
      field(
        copy.t(credit ? 'invoice.creditDateLabel' : 'invoice.invoiceDateLabel'),
        formatDate(snapshot.date),
      ),
      ...(credit
        ? []
        : [
            field(
              copy.t('invoice.dueDateLabel'),
              formatDate(snapshot.due_date),
            ),
          ]),
      ...supplyRows(parts),
      ...orderNumberRows(parts),
      ...payerReferenceRows(parts),
      ...warrantyClaimRows(snapshot, copy),
      ...(terms ? [field(copy.t('invoice.paymentTermsLabel'), terms)] : []),
    ],
  };
}

/** Seller beside the document data, the recipient below; schema 1 has no seller. */
function addressBlocks(parts: Parts): TypstBlock[] {
  const dach = isDachRechnungSnapshot(parts.snapshot);
  const left = dach ? sellerBlocks(parts) : recipientBlocks(parts);
  const columns: TypstBlock = {
    type: 'columns',
    columns: [left, [metaBlock(parts)]],
    widths: [1, 1],
  };
  return dach ? [columns, ...recipientBlocks(parts)] : [columns];
}

function vehicleHistoryLines(parts: Parts) {
  const { snapshot, copy, numbers } = parts;
  const { mileage, first_registration_date: registered } = snapshot;
  return [
    mileage != null &&
      `${copy.t('invoice.mileageLabel')}: ${numbers.formatQuantity(String(mileage))} km`,
    registered &&
      `${copy.t('invoice.firstRegistrationLabel')}: ${day(parts, registered)}`,
  ].filter((line): line is string => Boolean(line));
}

function vehicleBlocks(parts: Parts): TypstBlock[] {
  const { snapshot, copy } = parts;
  const vehicle = snapshot.vehicle;
  if (!vehicle) return [];
  return [
    { type: 'section', text: copy.t('invoice.vehicleSectionTitle') },
    {
      type: 'text',
      text: formatVehicleHeading(vehicle, String),
      style: 'strong',
    },
    ...textLines([
      vehicle.plate && `${copy.t('invoice.plateLabel')}: ${vehicle.plate}`,
      vehicle.vin && `${copy.t('invoice.vinLabel')}: ${vehicle.vin}`,
      ...vehicleHistoryLines(parts),
    ]),
  ];
}

function discountSuffix(
  { snapshot, copy, numbers }: Parts,
  item: InvoiceSnapshot['items'][number],
): string {
  const { line_discount_type: type, line_discount_value: value } = item;
  const supported = isDachRechnungSnapshot(snapshot) || copy.locale === 'de';
  if (!supported || !type || !value) return '';
  const label =
    type === 'PERCENTAGE'
      ? copy.t('invoice.lineDiscountPercent', {
          value: numbers.formatRate(value),
        })
      : copy.t('invoice.lineDiscountAmount', {
          value: numbers.formatAmount(value),
        });
  return ` (${label})`;
}

/** AUT-4352: a fixed-price line says so, a free one that it is free of charge. */
function fixedPriceSuffix(
  { copy }: Parts,
  item: InvoiceSnapshot['items'][number],
): string {
  if (!item.is_fixed_price || item.is_free_of_charge) return '';
  const key =
    Number(item.unit_price) === 0
      ? 'invoice.lineFreeOfCharge'
      : 'invoice.lineFixedPrice';
  return ` (${copy.t(key)})`;
}

/** An unknown catalog unit is printed as it is stored. */
function quantityText(
  { copy, numbers }: Parts,
  { quantity, unit }: InvoiceSnapshot['items'][number],
): string {
  const value = numbers.formatQuantity(quantity);
  return unit
    ? `${value} ${copy.t(`invoice.units.${unit}`, { defaultValue: unit })}`
    : value;
}

/** AUT-4555: below the NoVA line, how the amount was made; with a typed amount only the source. */
function novaSuffix(
  { copy, numbers }: Parts,
  { nova_details: nova }: InvoiceSnapshot['items'][number],
): string {
  if (!nova) return '';
  const text =
    nova.source === 'MANUAL'
      ? copy.t('invoice.novaSource', { source: nova.source_text })
      : copy.t('invoice.novaExplanation', {
          rate: numbers.formatRate(String(nova.rate)),
          co2: numbers.formatQuantity(String(nova.co2)),
          malus: numbers.formatAmount(nova.malus),
          deduction: numbers.formatAmount(nova.deduction),
        });
  return `\n${text}`;
}

function descriptionText(
  parts: Parts,
  item: InvoiceSnapshot['items'][number],
): string {
  const text = `${item.description}${fixedPriceSuffix(parts, item)}${discountSuffix(parts, item)}${novaSuffix(parts, item)}`;
  return item.part_number
    ? `${text}\n${parts.copy.t('invoice.partNumberLabel')}: ${item.part_number}`
    : text;
}

/** AUT-4775: a line given away says so where its amount stands. */
function priceCells(
  { copy, numbers }: Parts,
  item: InvoiceSnapshot['items'][number],
): [string, string] {
  if (item.is_free_of_charge) {
    return ['–', copy.t('invoice.lineFreeOfCharge')];
  }
  return [
    numbers.formatUnitPrice(item.unit_price),
    numbers.formatAmount(item.line_total),
  ];
}

function itemsTable(parts: Parts): TypstBlock {
  const { snapshot, copy } = parts;
  return {
    type: 'table',
    columns: [
      {
        label: copy.t('invoice.descriptionHeader'),
        width_mm: null,
        align: 'left',
      },
      { label: copy.t('invoice.quantityHeader'), width_mm: 22, align: 'right' },
      {
        label: copy.t('invoice.unitPriceHeader'),
        width_mm: 28,
        align: 'right',
      },
      { label: copy.t('invoice.totalHeader'), width_mm: 28, align: 'right' },
    ],
    rows: rowsByWarrantyClaim(snapshot, copy, (item) => ({
      cells: [
        descriptionText(parts, item),
        quantityText(parts, item),
        ...priceCells(parts, item),
      ],
    })),
  };
}

/** AUT-3334: with more than one rate, each VAT row names its share of the invoice discount. */
function taxRateLabel(
  { snapshot, copy, numbers }: Pick<Parts, 'snapshot' | 'copy' | 'numbers'>,
  bucket: NonNullable<InvoiceSnapshot['tax_breakdown']>[number],
): string {
  const rates = snapshot.invoice_discount?.rates ?? [];
  const share =
    rates.length > 1
      ? rates.find((entry) => Number(entry.rate) === Number(bucket.rate))
      : undefined;
  const values = {
    rate: numbers.formatRate(bucket.rate),
    net: numbers.formatAmount(bucket.net),
  };
  return share
    ? copy.t('invoice.taxRateRowDiscounted', {
        ...values,
        discount: numbers.formatAmount(`-${share.amount}`),
      })
    : copy.t('invoice.taxRateRow', values);
}

function invoiceDiscountBlocks({
  snapshot,
  copy,
  numbers,
}: Parts): TypstBlock[] {
  const discount = snapshot.invoice_discount;
  if (!discount) return [];
  return [
    {
      type: 'totals',
      rows: [
        field(
          copy.t('invoice.subtotalLabel'),
          numbers.formatAmount(discount.subtotal),
        ),
        field(
          copy.t('invoice.invoiceDiscountLabel'),
          numbers.formatAmount(`-${discount.amount}`),
        ),
      ],
    },
    { type: 'gap', mm: 2 },
  ];
}

function taxBreakdownBlocks({ snapshot, copy, numbers }: Parts): TypstBlock[] {
  if (!isDachRechnungSnapshot(snapshot) || !snapshot.tax_breakdown?.length) {
    return [];
  }
  return [
    {
      type: 'text',
      text: copy.t('invoice.taxBreakdownTitle'),
      style: 'strong',
      align: 'right',
    },
    {
      type: 'totals',
      rows: snapshot.tax_breakdown.map((bucket) =>
        field(
          taxRateLabel({ snapshot, copy, numbers }, bucket),
          numbers.formatAmount(bucket.tax),
        ),
      ),
    },
    { type: 'gap', mm: 2 },
  ];
}

/** AUT-3583/AUT-4444: trade-in and deposit already received, then what is left to pay. */
function partPaymentRows({ snapshot, copy, numbers, formatDate }: Parts) {
  const { in_kind_offset: tradeIn, deposit_paid: deposit } = snapshot;
  const parts = [
    ...(tradeIn
      ? [
          {
            label: `${copy.t('invoice.tradeInCreditLabel')}: ${tradeIn.description}`,
            amount: tradeIn.amount,
          },
        ]
      : []),
    ...(deposit
      ? [
          {
            label: copy.t('invoice.depositPaidLabel', {
              date: formatDate(`${deposit.received_on}T00:00:00.000Z`),
            }),
            amount: deposit.amount,
          },
        ]
      : []),
  ];
  if (parts.length === 0) return [];
  return [
    ...parts.map((part) =>
      field(part.label, numbers.formatAmount(`-${part.amount}`)),
    ),
    {
      ...field(
        copy.t('invoice.amountDueLabel'),
        numbers.formatAmount(
          amountDueAfterOffset(
            snapshot.total_gross,
            ...parts.map((part) => part.amount),
          ),
        ),
      ),
      strong: true,
    },
  ];
}

function netWithoutPassThrough({
  total_net,
  pass_through_total,
  nova_total,
}: InvoiceSnapshot): string {
  return pass_through_total || nova_total
    ? new Prisma.Decimal(total_net)
        .sub(pass_through_total ?? 0)
        .sub(nova_total ?? 0)
        .toFixed(2)
    : total_net;
}

function passThroughRows({ snapshot, copy, numbers }: Parts) {
  const rows = [
    ['invoice.passThroughLabel', snapshot.pass_through_total],
    ['invoice.novaLabel', snapshot.nova_total],
  ] as const;
  return rows.flatMap(([label, amount]) =>
    amount ? [field(copy.t(label), numbers.formatAmount(amount))] : [],
  );
}

function taxCaseNoteBlocks(snapshot: Parts['snapshot']): TypstBlock[] {
  return snapshot.tax_case
    ? [
        { type: 'gap', mm: 3 },
        { type: 'text', text: snapshot.tax_case.legal_text, style: 'small' },
      ]
    : [];
}

/** Margin scheme shows the gross amount and the legal note only, never net or tax. */
function totalsBlocks(parts: Parts): TypstBlock[] {
  const { snapshot, copy, numbers } = parts;
  const gross = {
    ...field(
      copy.t('invoice.grossLabel'),
      numbers.formatAmount(snapshot.total_gross),
    ),
    strong: true,
  };
  if (snapshot.tax_mode === 'MARGIN_SCHEME') {
    return [
      {
        type: 'keep',
        blocks: [
          { type: 'totals', rows: [gross, ...partPaymentRows(parts)] },
          { type: 'gap', mm: 3 },
          {
            type: 'text',
            text: resolveMarginSchemeLegalNote(snapshot.seller?.country_iso),
            style: 'small',
          },
        ],
      },
    ];
  }
  const rounding = snapshot.rounding_amount
    ? [
        field(
          copy.t('invoice.roundingLabel'),
          numbers.formatAmount(snapshot.rounding_amount),
        ),
      ]
    : [];
  return [
    {
      type: 'keep',
      blocks: [
        ...invoiceDiscountBlocks(parts),
        ...taxBreakdownBlocks(parts),
        {
          type: 'totals',
          rows: [
            field(
              copy.t('invoice.netLabel'),
              numbers.formatAmount(netWithoutPassThrough(snapshot)),
            ),
            field(
              copy.t('invoice.taxLabel'),
              numbers.formatAmount(snapshot.total_tax),
            ),
            ...passThroughRows(parts),
            ...rounding,
            gross,
          ],
        },
        ...taxCaseNoteBlocks(snapshot),
      ],
    },
  ];
}

function closingBlocks({ snapshot, copy }: Parts): TypstBlock[] {
  const notes: TypstBlock[] = snapshot.notes
    ? [
        { type: 'gap', mm: 4 },
        { type: 'section', text: copy.t('invoice.notesTitle') },
        { type: 'text', text: snapshot.notes },
      ]
    : [];
  const legal: TypstBlock[] = copy.legalNotice
    ? [
        { type: 'gap', mm: 4 },
        {
          type: 'box',
          blocks: [{ type: 'text', text: copy.legalNotice, style: 'small' }],
        },
      ]
    : [];
  return [...notes, ...legal];
}

function invoiceBlocks(parts: Parts): TypstBlock[] {
  return [
    titleBlock(parts),
    { type: 'gap', mm: 2 },
    ...originalReferenceBlocks(parts),
    ...addressBlocks(parts),
    ...vehicleBlocks(parts),
    { type: 'gap', mm: 3 },
    parts.snapshot.schema_version === 3
      ? deliveriesTable(parts, (item) => quantityText(parts, item))
      : itemsTable(parts),
    { type: 'gap', mm: 3 },
    ...totalsBlocks(parts),
    ...closingBlocks(parts),
  ];
}

/** A collective invoice (v3) prints its lines by delivery, so it cannot render without them. */
function assertSupportedSnapshot(snapshot: InvoiceSnapshot): void {
  const version: unknown = snapshot.schema_version;
  const supported =
    version === 3
      ? Boolean(snapshot.deliveries?.length)
      : version === undefined || version === 1 || version === 2;
  if (!supported) throw createRenderInputUnavailableError();
}

/** The frozen letterhead of a branded snapshot; a missing or altered logo fails closed. */
function resolveLetterhead(snapshot: InvoiceSnapshot, logoPng?: Buffer) {
  if (snapshot.template_version !== INVOICE_BRANDED_TEMPLATE_VERSION) {
    return { branding: plainBranding(), logoPng: undefined };
  }
  if (!snapshot.branding) throw createRenderInputUnavailableError();
  const hasLogo = resolveInvoiceLogoDataUrl(snapshot, logoPng) !== null;
  return {
    branding: letterheadBranding(snapshot.branding),
    logoPng: hasLogo ? logoPng : undefined,
  };
}

export function buildInvoiceDocument(
  snapshot: InvoiceSnapshot,
  options: InvoiceDocumentOptions,
): TypstDocument {
  assertSupportedSnapshot(snapshot);
  const { branding, logoPng } = resolveLetterhead(snapshot, options.logoPng);
  const copy = resolveInvoicePdfCopy(snapshot);
  const number = options.watermark
    ? (snapshot.invoice_number ?? '')
    : (snapshot.invoice_number ?? snapshot.id);
  const parts: Parts = {
    snapshot,
    copy,
    number,
    formatDate: createInvoicePdfDateFormatter(snapshot),
    numbers: createInvoicePdfNumberFormatter(snapshot),
  };
  const footerLabel = `${copy.title} ${number}`.trim();
  return {
    snapshot: {
      schema_version: 2,
      tenant_id: options.tenantId,
      locale: copy.locale,
      title: footerLabel,
      issued_on: isoDay(snapshot.date),
      footer: { label: footerLabel, page_numbers: true },
      watermark: options.watermark ?? null,
      branding,
      blocks: invoiceBlocks(parts),
    },
    logoPng,
    // Only a draft can still be corrected. The text of an issued document is frozen, so it prints
    // with a substitute instead of failing; new text is checked before it is frozen.
    substituteUnsupported: !options.watermark,
  };
}
