import type { DisplayLanguage } from '../../common/i18n/display-language.js';
import { createPdfTranslator } from '../../common/i18n/pdf-i18n.js';
import { authoritativeGermanNoticeText } from '../../common/i18n/pdf-legal-notice.js';
import type { InvoiceSnapshot } from '../../invoices/invoice-snapshot.js';
import {
  imageFromDataUrl,
  isoDay,
  letterheadBranding,
  plainBranding,
  type TypstBlock,
  type TypstDocument,
  type TypstField,
} from '../../pdf-typst/typst-document.js';
import {
  VIENNA_DATE_TIME,
  formatTreadMm,
  tyreReceiptLegalTexts,
  type TyreReceiptData,
  type TyreReceiptTenantTexts,
  type Translate,
} from './tyre-receipt.content.js';

export type TyreReceiptDocumentOptions = {
  documentLocale: DisplayLanguage;
  branding?: InvoiceSnapshot['branding'];
  logoPng?: Buffer;
  tenantTexts?: TyreReceiptTenantTexts;
};

/** Label/value rows without the ones that have nothing to print. */
function fields(rows: [string, string | number | null][]): TypstBlock {
  const filled: TypstField[] = rows.flatMap(([label, value]) =>
    value === null || value === '' ? [] : [{ label, value: String(value) }],
  );
  return { type: 'fields', rows: filled, label_width_mm: 45 };
}

function vehicleBlocks(data: TyreReceiptData, r: Translate): TypstBlock[] {
  const { vehicle } = data;
  if (!vehicle) return [];
  return [
    { type: 'section', text: r('vehicle') },
    fields([
      [r('plate'), vehicle.plate],
      [r('makeModel'), vehicle.makeModel],
      [r('vin'), vehicle.vin],
    ]),
  ];
}

function setBlocks(data: TyreReceiptData, r: Translate): TypstBlock[] {
  return [
    { type: 'section', text: r('setSection') },
    fields([
      [r('setLabel'), data.set.label],
      [r('season'), r(`season_${data.set.season}`)],
      [r('rimType'), r(`rim_${data.set.rimType ?? 'UNKNOWN'}`)],
      [r('tyreCount'), data.set.tyreCount],
      [r('storage'), data.storage],
      [
        r('odometer'),
        data.odometerKm === null ? null : `${data.odometerKm} km`,
      ],
      [r('conditionNotes'), data.conditionNotes],
      [r('employee'), data.employeeName],
    ]),
  ];
}

function wheelBlocks(
  data: TyreReceiptData,
  locale: DisplayLanguage,
  r: Translate,
): TypstBlock[] {
  if (data.wheels.length === 0) return [];
  return [
    { type: 'section', text: r('wheelsSection') },
    {
      type: 'table',
      columns: [
        { label: r('position'), width_mm: 30, align: 'left' },
        { label: r('tyre'), width_mm: null, align: 'left' },
        { label: r('size'), width_mm: 34, align: 'left' },
        { label: r('dot'), width_mm: 20, align: 'left' },
        { label: r('tread'), width_mm: 24, align: 'right' },
      ],
      rows: data.wheels.map((wheel) => ({
        cells: [
          r(`pos_${wheel.position}`),
          wheel.tyre,
          wheel.size,
          wheel.dot,
          `${formatTreadMm(wheel.lowestTreadMm, locale)} mm`,
        ],
      })),
    },
  ];
}

function signatureBlocks(
  data: TyreReceiptData,
  locale: DisplayLanguage,
  r: Translate,
  imageName: string | null,
): TypstBlock[] {
  const { signature } = data;
  if (!signature) return [];
  const signedAt = VIENNA_DATE_TIME(signature.signedAt, locale);
  return [
    {
      type: 'keep',
      blocks: [
        { type: 'section', text: r('signatureSection') },
        {
          type: 'signature',
          image: imageName,
          caption: `${r('signedBy')}: ${signature.signerName}\n${r('signedAt')}: ${signedAt}`,
        },
        { type: 'text', text: signature.acknowledgementText, style: 'small' },
      ],
    },
  ];
}

function legalBlocks(
  r: Translate,
  locale: DisplayLanguage,
  tenantTexts: TyreReceiptTenantTexts | undefined,
): TypstBlock[] {
  const legal = tyreReceiptLegalTexts(r, tenantTexts);
  const small = (text: string): TypstBlock => ({
    type: 'text',
    text,
    style: 'small',
  });
  const notice = authoritativeGermanNoticeText(locale);
  return [
    { type: 'section', text: r('legalSection') },
    small(legal.liability),
    ...(legal.liabilityExtra ? [small(legal.liabilityExtra)] : []),
    small(legal.gdpr),
    { type: 'text', text: legal.noPrices, style: 'strong' },
    ...(notice
      ? [{ type: 'box', blocks: [small(notice)] } satisfies TypstBlock]
      : []),
  ];
}

export function buildTyreReceiptDocument(
  tenantId: string,
  data: TyreReceiptData,
  options: TyreReceiptDocumentOptions,
): TypstDocument {
  const { documentLocale: locale, branding } = options;
  const t = createPdfTranslator(locale);
  const r: Translate = (key, values) => t(`tyreReceipt.${key}`, values);
  const signature = imageFromDataUrl(
    'signature',
    data.signature?.pngDataUrl ?? null,
  );
  return {
    logoPng: branding?.logo ? options.logoPng : undefined,
    images: signature ? { [signature.name]: signature.bytes } : undefined,
    // The check-in event and its note cannot be edited, and the customer may already have signed.
    substituteUnsupported: true,
    snapshot: {
      schema_version: 2,
      tenant_id: tenantId,
      locale,
      title: `${r('title')} ${data.receiptNo}`,
      issued_on: isoDay(data.occurredAt),
      footer: {
        label: `${r('title')} ${data.receiptNo}`,
        page_numbers: true,
      },
      watermark: null,
      branding: branding ? letterheadBranding(branding) : plainBranding(),
      blocks: [
        { type: 'title', text: r('title') },
        { type: 'text', text: r('subtitle'), style: 'muted' },
        { type: 'text', text: r('l1Nature'), style: 'small' },
        fields([
          [r('receiptNo'), data.receiptNo],
          [r('dateTime'), VIENNA_DATE_TIME(data.occurredAt, locale)],
          [r('customer'), data.customerName],
        ]),
        ...vehicleBlocks(data, r),
        ...setBlocks(data, r),
        ...wheelBlocks(data, locale, r),
        { type: 'text', text: r('l2Condition'), style: 'small' },
        ...signatureBlocks(data, locale, r, signature?.name ?? null),
        ...legalBlocks(r, locale, options.tenantTexts),
      ],
    },
  };
}
