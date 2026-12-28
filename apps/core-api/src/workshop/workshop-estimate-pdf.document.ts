import { resolveDocumentLanguage } from '../common/i18n/locale-resolution.js';
import { createPdfTranslator } from '../common/i18n/pdf-i18n.js';
import {
  isoDay,
  letterheadBranding,
  type TypstBlock,
  type TypstDocument,
  type TypstTableColumn,
} from '../pdf-typst/typst-document.js';
import {
  estimateFooterLabel,
  estimateLineHeaders,
  estimateLineValues,
  estimateMetaRows,
  estimateParties,
  estimateTaxBreakdown,
  estimateTitle,
  estimateTotalRows,
  resolveEstimatePdfTranslator,
} from './workshop-estimate-pdf.content.js';
import type { WorkshopEstimateSnapshot } from './workshop-estimate-snapshot.js';

export type WorkshopEstimateDocumentInput = {
  tenantId: string;
  snapshot: WorkshopEstimateSnapshot;
  /** Frozen logo bytes. The caller has checked them against the snapshot hash. */
  logoPng?: Buffer;
  /** Marks every page as an unsent draft. */
  draft?: boolean;
};

type Translator = ReturnType<typeof resolveEstimatePdfTranslator>;

/** Widths of item number and figures; the description takes the rest. */
const GROSS_WIDTHS = [22, null, 24, 16, 30];
const NET_WIDTHS = [22, null, 24, 28, 16, 28];

function linesTable(
  snapshot: WorkshopEstimateSnapshot,
  t: Translator,
): TypstBlock {
  const grossDisplay = snapshot.document.price_display === 'GROSS';
  const widths = grossDisplay ? GROSS_WIDTHS : NET_WIDTHS;
  const columns = estimateLineHeaders(snapshot, t).map(
    (label, index): TypstTableColumn => ({
      label,
      width_mm: widths[index] ?? null,
      align: index >= 2 ? 'right' : 'left',
    }),
  );
  const rows = snapshot.lines.map((line) => {
    const values = estimateLineValues(
      line,
      grossDisplay,
      t,
      snapshot.hide_parts_discount,
    );
    return {
      cells: [
        values.itemNo,
        `${values.kind}\n${values.description}`,
        ...values.figures,
      ],
    };
  });
  return { type: 'table', columns, rows };
}

function taxBreakdownBlocks(
  snapshot: WorkshopEstimateSnapshot,
  t: Translator,
): TypstBlock[] {
  const breakdown = estimateTaxBreakdown(snapshot, t);
  if (breakdown.rows.length === 0) return [];
  return [
    {
      type: 'table',
      columns: breakdown.headers.map((label) => ({
        label,
        width_mm: null,
        align: 'right',
      })),
      rows: breakdown.rows.map((cells) => ({ cells })),
    },
  ];
}

function legalBlocks(snapshot: WorkshopEstimateSnapshot): TypstBlock[] {
  const locale = resolveDocumentLanguage(snapshot);
  const paragraphBlock = (paragraphs: string[]): TypstBlock => ({
    type: 'keep',
    blocks: paragraphs.map((text): TypstBlock => ({
      type: 'text',
      text,
      style: 'small',
    })),
  });
  // AUT-3884: the translation ends with the "German applies" notice; the German original follows it.
  if (locale === 'en' && snapshot.legal_en) {
    return [
      paragraphBlock(snapshot.legal_en.paragraphs),
      {
        type: 'section',
        text: createPdfTranslator(locale)('estimate.germanLegalHeading'),
      },
      paragraphBlock(snapshot.legal.paragraphs),
    ];
  }
  const notice: TypstBlock[] =
    locale === 'de'
      ? []
      : [
          {
            type: 'box',
            blocks: [
              {
                type: 'text',
                text: createPdfTranslator(locale)(
                  'legal.authoritativeGermanNotice',
                ),
                style: 'small',
              },
            ],
          },
        ];
  return [...notice, paragraphBlock(snapshot.legal.paragraphs)];
}

/** The frozen (or draft) estimate version as a document. */
export function buildWorkshopEstimateDocument({
  tenantId,
  snapshot,
  logoPng,
  draft = false,
}: WorkshopEstimateDocumentInput): TypstDocument {
  const locale = resolveDocumentLanguage(snapshot);
  const t = resolveEstimatePdfTranslator(snapshot);
  const { title, versionLine } = estimateTitle(snapshot, t);
  const draftMark = locale === 'en' ? 'DRAFT' : 'ENTWURF';
  return {
    logoPng: snapshot.branding.logo ? logoPng : undefined,
    snapshot: {
      schema_version: 2,
      tenant_id: tenantId,
      locale,
      title: snapshot.document.estimate_number,
      issued_on: isoDay(snapshot.document.issued_at),
      footer: { label: estimateFooterLabel(snapshot), page_numbers: true },
      watermark: draft ? draftMark : null,
      branding: letterheadBranding(snapshot.branding),
      blocks: [
        { type: 'title', text: title, aside: versionLine },
        {
          type: 'fields',
          rows: estimateMetaRows(snapshot, t),
          label_width_mm: 45,
        },
        {
          type: 'columns',
          columns: estimateParties(snapshot, t).map((party): TypstBlock[] => [
            { type: 'section', text: party.title },
            { type: 'text', text: party.lines.join('\n') },
          ]),
        },
        linesTable(snapshot, t),
        { type: 'totals', rows: estimateTotalRows(snapshot, t) },
        ...taxBreakdownBlocks(snapshot, t),
        ...legalBlocks(snapshot),
      ],
    },
  };
}
