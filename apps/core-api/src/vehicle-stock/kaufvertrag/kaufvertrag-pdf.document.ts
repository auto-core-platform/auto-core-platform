import type { VehicleSaleStatus } from '@prisma/client';
import { resolveDocumentLanguage } from '../../common/i18n/locale-resolution.js';
import { createPdfTranslator } from '../../common/i18n/pdf-i18n.js';
import { DOCUMENT_BRAND_DECORATIVE_TEXT_MAX_CODE_POINTS } from '../../document-branding/document-branding-limits.js';
import {
  isoDay,
  letterheadBranding,
  type TypstBlock,
  type TypstDocument,
} from '../../pdf-typst/typst-document.js';
import {
  formatDeDay,
  KAUFVERTRAG_GARANTIE_HEADING,
  KAUFVERTRAG_GARANTIE_NOTE,
  kaufvertragBuyerLines,
  kaufvertragColors,
  kaufvertragGarantieDuration,
  kaufvertragSellerLines,
  kaufvertragVehicleRows,
  kaufvertragWarrantyText,
  kaufvertragWording,
  type KaufvertragWording,
} from './kaufvertrag-pdf.content.js';
import type { KaufvertragSnapshot } from './kaufvertrag-snapshot.js';

function partyColumn(heading: string, lines: string[]): TypstBlock[] {
  const [name = '', ...rest] = lines;
  return [
    { type: 'section', text: heading },
    { type: 'text', text: name, style: 'strong' },
    { type: 'text', text: rest.join('\n') },
  ];
}

function warrantyBlocks(snapshot: KaufvertragSnapshot): TypstBlock[] {
  const { heading, paragraphs, presumption } =
    kaufvertragWarrantyText(snapshot);
  const note: TypstBlock[] = presumption
    ? [
        {
          type: 'box',
          blocks: [
            { type: 'text', text: presumption.heading, style: 'strong' },
            { type: 'text', text: presumption.text, style: 'small' },
          ],
        },
      ]
    : [];
  return [
    {
      type: 'keep',
      blocks: [
        { type: 'section', text: heading },
        ...paragraphs.map((text): TypstBlock => ({ type: 'text', text })),
        ...note,
      ],
    },
  ];
}

function garantieBlocks(snapshot: KaufvertragSnapshot): TypstBlock[] {
  const { garantie } = snapshot;
  if (!garantie) return [];
  const terms: TypstBlock[] = garantie.terms
    ? [{ type: 'text', text: garantie.terms }]
    : [];
  return [
    {
      type: 'box',
      blocks: [
        { type: 'section', text: KAUFVERTRAG_GARANTIE_HEADING },
        { type: 'text', text: KAUFVERTRAG_GARANTIE_NOTE, style: 'muted' },
        {
          type: 'text',
          text: kaufvertragGarantieDuration(garantie.duration_months),
        },
        ...terms,
      ],
    },
  ];
}

function signatureBlock(
  snapshot: KaufvertragSnapshot,
  label: KaufvertragWording['label'],
): TypstBlock {
  const field = (caption: string): TypstBlock[] => [
    { type: 'signature', image: null, caption },
  ];
  return {
    type: 'keep',
    blocks: [
      { type: 'gap', mm: 6 },
      {
        type: 'columns',
        columns: [
          field(label('signatureSeller')),
          field(label('signatureBuyer')),
        ],
      },
    ],
  };
}

function legalNoticeBlocks(snapshot: KaufvertragSnapshot): TypstBlock[] {
  const locale = resolveDocumentLanguage(snapshot);
  if (locale === 'de') return [];
  const text = createPdfTranslator(locale)('legal.authoritativeGermanNotice');
  return [{ type: 'box', blocks: [{ type: 'text', text, style: 'small' }] }];
}

/** Header: logo and seller name; footer: seller, contract number and page numbers. */
function branding(snapshot: KaufvertragSnapshot) {
  const headerText = [...snapshot.seller.name]
    .slice(0, DOCUMENT_BRAND_DECORATIVE_TEXT_MAX_CODE_POINTS)
    .join('');
  const colors = kaufvertragColors(snapshot);
  return letterheadBranding({
    tokens: {
      primary_color: colors.primary,
      secondary_color: colors.secondary,
      header_band: 'none',
      footer_band: 'none',
      header_text: headerText,
      footer_text: '',
    },
    logo: snapshot.branding.logo,
  });
}

/** The frozen Kaufvertrag facts as a document; nothing outside the snapshot is read. */
export function buildKaufvertragDocument(
  tenantId: string,
  snapshot: KaufvertragSnapshot,
  logoPng: Buffer | undefined,
  saleStatus: VehicleSaleStatus,
): TypstDocument {
  const { sale } = snapshot;
  const { t, label } = kaufvertragWording(snapshot);
  const meta = `${label('contractNumberLabel')} ${sale.sale_number} · ${label('contractDateLabel')} ${formatDeDay(sale.contract_concluded_at)} · ${label('handoverLabel')} ${formatDeDay(sale.handed_over_at)}`;
  return {
    logoPng: snapshot.branding.logo ? logoPng : undefined,
    // The guarantee terms can only be edited while the sale is a draft.
    substituteUnsupported: saleStatus !== 'DRAFT',
    snapshot: {
      schema_version: 2,
      tenant_id: tenantId,
      locale: resolveDocumentLanguage(snapshot),
      title: sale.sale_number,
      issued_on: isoDay(sale.contract_concluded_at),
      footer: {
        label: `${snapshot.seller.name.slice(0, 200)} · Vertrag ${sale.sale_number}`,
        page_numbers: true,
      },
      watermark: null,
      branding: branding(snapshot),
      blocks: [
        ...(t ? legalNoticeBlocks(snapshot) : []),
        { type: 'title', text: label('titleFull') },
        { type: 'text', text: meta, style: 'muted' },
        {
          type: 'columns',
          columns: [
            partyColumn(
              label('sellerHeading'),
              kaufvertragSellerLines(snapshot, t),
            ),
            partyColumn(
              label('buyerHeading'),
              kaufvertragBuyerLines(snapshot, t),
            ),
          ],
        },
        { type: 'section', text: label('vehicleHeading') },
        {
          type: 'fields',
          rows: kaufvertragVehicleRows(snapshot, label),
          label_width_mm: 55,
        },
        ...warrantyBlocks(snapshot),
        ...garantieBlocks(snapshot),
        signatureBlock(snapshot, label),
      ],
    },
  };
}
