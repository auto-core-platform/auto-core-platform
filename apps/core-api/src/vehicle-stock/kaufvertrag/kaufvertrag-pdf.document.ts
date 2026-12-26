import type { VehicleSaleStatus } from '@prisma/client';
import { resolveDocumentLanguage } from '../../common/i18n/locale-resolution.js';
import { createPdfTranslator } from '../../common/i18n/pdf-i18n.js';
import {
  isoDay,
  type TypstBlock,
  type TypstDocument,
} from '../../pdf-typst/typst-document.js';
import {
  contractLetterhead,
  formatDeDay,
  kaufvertragBuyerLines,
  kaufvertragSellerLines,
  kaufvertragVehicleRows,
  kaufvertragWording,
  type KaufvertragWording,
} from './kaufvertrag-pdf.content.js';
import { kaufvertragClauses } from './kaufvertrag-pdf.clauses.js';
import type { KaufvertragSnapshot } from './kaufvertrag-snapshot.js';

function partyColumn(heading: string, lines: string[]): TypstBlock[] {
  const [name = '', ...rest] = lines;
  return [
    { type: 'section', text: heading },
    { type: 'text', text: name, style: 'strong' },
    { type: 'text', text: rest.join('\n') },
  ];
}

/** Each clause under its running number; a clause stays together with its signature. */
function clauseBlocks(snapshot: KaufvertragSnapshot): TypstBlock[] {
  return kaufvertragClauses(snapshot).map(({ title, blocks }, index) => ({
    type: 'keep',
    blocks: [{ type: 'section', text: `${index + 2}. ${title}` }, ...blocks],
  }));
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
      branding: contractLetterhead(snapshot.seller.name, snapshot),
      blocks: [
        ...legalNoticeBlocks(snapshot),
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
        { type: 'section', text: `1. ${label('vehicleHeading')}` },
        {
          type: 'fields',
          rows: kaufvertragVehicleRows(snapshot, label),
          label_width_mm: 55,
        },
        ...clauseBlocks(snapshot),
        signatureBlock(snapshot, label),
      ],
    },
  };
}
