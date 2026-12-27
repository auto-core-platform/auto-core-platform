/**
 * AUT-4489: the German register receipt (§ 6 KassenSichV), for receipt paper and A4. Always German;
 * everything comes from the frozen movement, so a reprint has the same content.
 */
import { resolveCountryPack } from '../../common/country-pack/country-pack.registry.js';
import {
  isoDay,
  plainBranding,
  type TypstBlock,
  type TypstDocument,
} from '../../pdf-typst/typst-document.js';
import type {
  ReceiptSnapshot,
  StoredTseTransaction,
} from './receipt-snapshot.js';

export const RECEIPT_TEXTS = {
  title: 'Kassenbeleg',
  cancellation: 'Stornobeleg',
  copy: 'Kopie',
  test: 'TEST – kein gültiger Beleg',
  outage: 'TSE ausgefallen',
  vatHint: 'Umsatzsteuer siehe Rechnung',
} as const;

const PAYMENT_KINDS = { CASH: 'Bar', CARD: 'Karte' } as const;

export type ReceiptInput = {
  number: number;
  registerName: string;
  snapshot: ReceiptSnapshot;
  /** `null` when the TSE failed. */
  tse: StoredTseTransaction | null;
  startedAt: Date;
  endedAt: Date;
  copy: boolean;
  format: 'THERMAL' | 'A4';
  /** PNG of the provider's QR code. */
  qrCode: Buffer | null;
};

const { timeZone } = resolveCountryPack('DE');

function dateTime(value: Date | string): string {
  return new Intl.DateTimeFormat('de-DE', {
    timeZone,
    dateStyle: 'medium',
    timeStyle: 'medium',
  }).format(new Date(value));
}

function date(value: string): string {
  return new Intl.DateTimeFormat('de-DE', {
    timeZone,
    dateStyle: 'medium',
  }).format(new Date(value));
}

export function euro(amount: string): string {
  return new Intl.NumberFormat('de-DE', {
    style: 'currency',
    currency: 'EUR',
  }).format(Number(amount));
}

export const strong = (text: string): TypstBlock => ({
  type: 'text',
  text,
  style: 'strong',
});

export const line = (text: string): TypstBlock => ({ type: 'text', text });

export function companyLines(
  company: ReceiptSnapshot['company'],
  vatIdLabel = 'USt-IdNr.',
): string {
  const taxNumber = company.taxNumber
    ? `Steuernummer ${company.taxNumber}`
    : '';
  return [
    company.name,
    company.addressStreet,
    `${company.addressZip} ${company.addressCity}`.trim(),
    company.vatId ? `${vatIdLabel} ${company.vatId}` : taxNumber,
  ]
    .filter(Boolean)
    .join('\n');
}

function headBlocks(input: ReceiptInput): TypstBlock[] {
  const { company, env, correction, paper } = input.snapshot;
  return [
    line(companyLines(company)),
    {
      type: 'title',
      text: correction ? RECEIPT_TEXTS.cancellation : RECEIPT_TEXTS.title,
    },
    ...(env === 'TEST' ? [strong(RECEIPT_TEXTS.test)] : []),
    ...(input.copy ? [strong(RECEIPT_TEXTS.copy)] : []),
    ...(input.tse ? [] : [strong(RECEIPT_TEXTS.outage)]),
    ...(correction
      ? [
          line(
            `Storno zu Beleg Nr. ${correction.number}\nGrund: ${correction.reason}`,
          ),
        ]
      : []),
    ...(paper
      ? [
          line(
            `Nacherfassung zum Papierbeleg ${paper.number} vom ${dateTime(paper.time)}`,
          ),
        ]
      : []),
  ];
}

function timeBlocks(input: ReceiptInput): TypstBlock {
  // With a signature the TSE times are printed as returned; without one, ACP's.
  const started = input.tse?.startedAt ?? input.startedAt;
  const ended = input.tse?.endedAt ?? input.endedAt;
  return {
    type: 'fields',
    rows: [
      { label: 'Beleg Nr.', value: `${input.number}` },
      { label: 'Datum', value: date(new Date(ended).toISOString()) },
      { label: 'Beginn', value: dateTime(started) },
      { label: 'Ende', value: dateTime(ended) },
      { label: 'Kasse', value: input.registerName },
      ...(input.snapshot.cashierName
        ? [{ label: 'Bedienung', value: input.snapshot.cashierName }]
        : []),
    ],
  };
}

/** A credit without a credit note names the invoice it stands on, never as a credit note. */
function receiptEntryText(entry: ReceiptSnapshot['invoices'][number]): string {
  const reference = `${entry.number} vom ${date(entry.date)}`;
  if (!entry.refund) {
    return `Zahlung zu Rechnung ${reference}, ${RECEIPT_TEXTS.vatHint}`;
  }
  if (entry.overpayment) return `Auszahlung Guthaben zu Rechnung ${reference}`;
  return `Auszahlung zu Gutschrift ${reference}${entry.oldInvoice ? `, Rechnung ${entry.oldInvoice}` : ''}`;
}

export function amountBlocks({
  snapshot,
}: Pick<ReceiptInput, 'snapshot'>): TypstBlock[] {
  const total = snapshot.tenders.reduce(
    (sum, tender) => sum + Math.round(Number(tender.amount) * 100),
    0,
  );
  const extra = [
    ...(snapshot.cashGiven
      ? [{ label: 'Bar gegeben', value: euro(snapshot.cashGiven) }]
      : []),
    ...(snapshot.change
      ? [{ label: 'Rückgeld', value: euro(snapshot.change) }]
      : []),
  ];
  return [
    { type: 'rule' },
    ...snapshot.invoices.flatMap((invoice): TypstBlock[] => [
      line(receiptEntryText(invoice)),
      { type: 'totals', rows: [{ label: '', value: euro(invoice.amount) }] },
    ]),
    { type: 'rule' },
    {
      type: 'totals',
      rows: [
        { label: 'Summe', value: euro((total / 100).toFixed(2)), strong: true },
        ...snapshot.tenders.map((tender) => ({
          label: PAYMENT_KINDS[tender.kind],
          value: euro(tender.amount),
        })),
        ...extra,
      ],
    },
    { type: 'rule' },
  ];
}

function tseBlocks(input: ReceiptInput): TypstBlock[] {
  const serial = `Seriennummer Kasse: ${input.snapshot.registerSerial}`;
  const { tse } = input;
  if (!tse) return [line(serial), strong(RECEIPT_TEXTS.outage)];
  return [
    line(
      [
        `Transaktion Nr.: ${tse.number}`,
        `Signaturzähler: ${tse.signature.counter}`,
        serial,
        `Seriennummer TSE: ${tse.tssSerialNumber}`,
      ].join('\n'),
    ),
    {
      type: 'text',
      text: `Prüfwert: ${tse.signature.value}`,
      style: 'small',
    },
    ...(input.qrCode ? [qrImage] : []),
  ];
}

/** Paper size, footer and branding of a register receipt, for both countries. */
export function receiptDocument(
  tenantId: string,
  input: Pick<ReceiptInput, 'endedAt' | 'format' | 'qrCode'> & {
    title: string;
  },
  blocks: TypstBlock[],
): TypstDocument {
  const { title } = input;
  return {
    images: input.qrCode ? { 'tse-qr.png': input.qrCode } : undefined,
    // Names and reasons are frozen with the movement and cannot be corrected any more.
    substituteUnsupported: true,
    snapshot: {
      schema_version: 2,
      tenant_id: tenantId,
      locale: 'de',
      title,
      issued_on: isoDay(input.endedAt),
      ...(input.format === 'THERMAL' ? { page: 'receipt-80' as const } : {}),
      footer: { label: title, page_numbers: input.format === 'A4' },
      watermark: null,
      branding: plainBranding(),
      blocks,
    },
  };
}

export const qrImage: TypstBlock = {
  type: 'image',
  name: 'tse-qr.png',
  width_mm: 45,
  height_mm: 45,
  align: 'center',
};

export function buildRegisterReceiptDocument(
  tenantId: string,
  input: ReceiptInput,
): TypstDocument {
  return receiptDocument(
    tenantId,
    { ...input, title: `${RECEIPT_TEXTS.title} ${input.number}` },
    [
      ...headBlocks(input),
      timeBlocks(input),
      ...amountBlocks(input),
      ...tseBlocks(input),
    ],
  );
}
