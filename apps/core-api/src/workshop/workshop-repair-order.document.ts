import { WorkshopRepairOrderPriceMode } from '@prisma/client';
import { createDocumentNumberFormatter } from '../common/format/document-number-format.js';
import { formatLocaleForDisplayLanguage } from '../common/i18n/display-language.js';
import type { InvoiceSnapshot } from '../invoices/invoice-snapshot.js';
import {
  isoDay,
  letterheadBranding,
  plainBranding,
  type TypstBlock,
  type TypstDocument,
} from '../pdf-typst/typst-document.js';
import type { RepairOrderSnapshot } from './workshop-repair-order.content.js';

export type RepairOrderDocumentInput = {
  tenantId: string;
  snapshot: RepairOrderSnapshot;
  /** Null: the sheet to print and sign on paper. */
  signature: { png: Buffer; signedByName: string } | null;
  /** When the document was created; for a signature the signing time. */
  issuedAt: Date;
  branding?: InvoiceSnapshot['branding'];
  logoPng?: Buffer;
};

const COPY = {
  de: {
    title: 'Reparaturauftrag',
    order: 'Auftrag',
    date: 'Datum',
    customer: 'Kunde',
    payer: 'Rechnung an',
    vehicle: 'Fahrzeug',
    plate: 'Kennzeichen',
    vin: 'Fahrgestellnummer',
    mileage: 'Kilometerstand',
    wishedDate: 'Gewünschter Termin',
    request: 'Anliegen des Kunden',
    tasks: 'Beauftragte Arbeiten',
    price: 'Preisangabe',
    lines: 'Preis laut Positionen inkl. USt.',
    limit: 'Kostenobergrenze inkl. USt.',
    effort: 'Abrechnung nach Aufwand',
    terms: 'Bedingungen (Version',
    signedBy: 'Unterschrieben von',
    signedAt: 'Unterschrieben am',
    blank: 'Datum, Unterschrift Kunde',
  },
  en: {
    title: 'Repair order',
    order: 'Order',
    date: 'Date',
    customer: 'Customer',
    payer: 'Invoice to',
    vehicle: 'Vehicle',
    plate: 'Registration',
    vin: 'VIN',
    mileage: 'Mileage',
    wishedDate: 'Wished date',
    request: "Customer's request",
    tasks: 'Ordered work',
    price: 'Price information',
    lines: 'Price of the entered items incl. VAT',
    limit: 'Upper limit incl. VAT',
    effort: 'Billed according to effort',
    terms: 'Terms (version',
    signedBy: 'Signed by',
    signedAt: 'Signed at',
    blank: 'Date, customer signature',
  },
} as const;

type Copy = (typeof COPY)[keyof typeof COPY];

/** Dates and numbers follow the language of the document. */
const intlLocale = ({ locale }: RepairOrderSnapshot) =>
  locale === 'de' ? 'de-AT' : 'en-GB';
type Party = NonNullable<RepairOrderSnapshot['customer']>;

function lines(values: (string | null | undefined)[]): TypstBlock[] {
  const text = values.filter(Boolean).join('\n');
  return text ? [{ type: 'text', text }] : [];
}

function partyBlocks(title: string, party: Party | null): TypstBlock[] {
  return [
    { type: 'section', text: title },
    { type: 'text', text: party?.name || '—', style: 'strong' },
    ...(party
      ? lines([
          party.address_street,
          [party.address_zip, party.address_city].filter(Boolean).join(' '),
          party.phone,
          party.email,
        ])
      : []),
  ];
}

function vehicleBlocks(
  snapshot: RepairOrderSnapshot,
  copy: Copy,
): TypstBlock[] {
  const { vehicle } = snapshot;
  return [
    { type: 'section', text: copy.vehicle },
    {
      type: 'text',
      text: `${vehicle.make} ${vehicle.model}`,
      style: 'strong',
    },
    ...lines([
      vehicle.plate && `${copy.plate}: ${vehicle.plate}`,
      vehicle.vin && `${copy.vin}: ${vehicle.vin}`,
      vehicle.mileage === null
        ? null
        : `${copy.mileage}: ${new Intl.NumberFormat(intlLocale(snapshot)).format(vehicle.mileage)} km`,
    ]),
  ];
}

function headBlocks(
  { snapshot, issuedAt }: RepairOrderDocumentInput,
  copy: Copy,
): TypstBlock[] {
  const date = new Intl.DateTimeFormat(intlLocale(snapshot), {
    dateStyle: 'medium',
    timeZone: snapshot.time_zone,
  }).format(issuedAt);
  const { company } = snapshot;
  return [
    { type: 'title', text: copy.title },
    {
      type: 'columns',
      columns: [
        lines([
          `${copy.order}: ${snapshot.order_number}`,
          `${copy.date}: ${date}`,
        ]),
        company
          ? [
              { type: 'text', text: company.name, style: 'strong' },
              ...lines([
                company.address_street,
                [company.address_zip, company.address_city]
                  .filter(Boolean)
                  .join(' '),
                company.phone,
                company.email,
              ]),
            ]
          : [],
      ],
    },
    {
      type: 'columns',
      columns: [
        partyBlocks(copy.customer, snapshot.customer),
        vehicleBlocks(snapshot, copy),
      ],
    },
    ...(snapshot.payer ? partyBlocks(copy.payer, snapshot.payer) : []),
  ];
}

function workBlocks(
  { snapshot }: RepairOrderDocumentInput,
  copy: Copy,
): TypstBlock[] {
  const blocks: TypstBlock[] = [];
  if (snapshot.wished_date) {
    // A calendar day, not an instant: read and written in UTC.
    const value = new Intl.DateTimeFormat(intlLocale(snapshot), {
      dateStyle: 'medium',
      timeZone: 'UTC',
    }).format(new Date(`${snapshot.wished_date}T00:00:00.000Z`));
    blocks.push({
      type: 'fields',
      rows: [{ label: copy.wishedDate, value }],
      label_width_mm: 55,
    });
  }
  if (snapshot.reported_issue) {
    blocks.push(
      { type: 'section', text: copy.request },
      { type: 'text', text: snapshot.reported_issue },
    );
  }
  blocks.push(
    { type: 'section', text: copy.tasks },
    ...(snapshot.tasks.length
      ? lines(snapshot.tasks.map((task) => `• ${task.title}`))
      : lines(['—'])),
  );
  return blocks;
}

function priceText({ price, locale }: RepairOrderSnapshot, copy: Copy): string {
  const money = createDocumentNumberFormatter(
    formatLocaleForDisplayLanguage(locale),
  );
  const amount = (cents: number | null) =>
    cents === null ? '—' : money.formatAmount(cents / 100);
  if (price.mode === WorkshopRepairOrderPriceMode.UPPER_LIMIT) {
    return `${copy.limit}: ${amount(price.upper_limit_cents)}`;
  }
  if (price.mode === WorkshopRepairOrderPriceMode.LINES) {
    return `${copy.lines}: ${amount(price.lines_total_gross_cents)}`;
  }
  return copy.effort;
}

function termsBlocks(snapshot: RepairOrderSnapshot, copy: Copy): TypstBlock[] {
  const { terms } = snapshot;
  if (!terms) return [];
  return [
    { type: 'section', text: `${copy.terms} ${terms.version})` },
    { type: 'text', text: terms.body, style: 'small' },
  ];
}

function signatureBlock(
  { signature, issuedAt, snapshot }: RepairOrderDocumentInput,
  copy: Copy,
): TypstBlock {
  if (!signature) {
    return { type: 'signature', image: null, caption: copy.blank };
  }
  const at = new Intl.DateTimeFormat(intlLocale(snapshot), {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: snapshot.time_zone,
  }).format(issuedAt);
  return {
    type: 'signature',
    image: 'signature.png',
    caption: `${copy.signedBy}: ${signature.signedByName}\n${copy.signedAt}: ${at}`,
  };
}

/** AUT-4909: the repair order the customer signs at drop-off, built only from the frozen snapshot. */
export function buildRepairOrderDocument(
  input: RepairOrderDocumentInput,
): TypstDocument {
  const { snapshot, signature, branding } = input;
  const copy = COPY[snapshot.locale];
  const title = `${copy.title} ${snapshot.order_number}`;
  return {
    logoPng: branding?.logo ? input.logoPng : undefined,
    images: signature ? { 'signature.png': signature.png } : {},
    // Frozen when created: nobody can correct the text any more.
    substituteUnsupported: true,
    snapshot: {
      schema_version: 2,
      tenant_id: input.tenantId,
      locale: snapshot.locale,
      title,
      issued_on: isoDay(input.issuedAt),
      footer: { label: title, page_numbers: true },
      watermark: null,
      branding: branding ? letterheadBranding(branding) : plainBranding(),
      blocks: [
        ...headBlocks(input, copy),
        ...workBlocks(input, copy),
        { type: 'section', text: copy.price },
        { type: 'text', text: priceText(snapshot, copy), style: 'strong' },
        ...termsBlocks(snapshot, copy),
        { type: 'gap', mm: 4 },
        { type: 'keep', blocks: [signatureBlock(input, copy)] },
      ],
    },
  };
}
