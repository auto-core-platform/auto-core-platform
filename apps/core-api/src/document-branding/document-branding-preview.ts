import { createHash } from 'node:crypto';
import {
  isoDay,
  letterheadBranding,
  type TypstDocument,
} from '../pdf-typst/typst-document.js';
import {
  FOOTER_DECORATIVE_MAX_LINES,
  FOOTER_DECORATIVE_WIDTH_MM,
  HEADER_DECORATIVE_MAX_LINES,
  HEADER_DECORATIVE_WIDTH_MM,
  wrapAndEllipsizeDecorativeText,
} from './decorative-text-layout.js';
import { validateDocumentBrandTheme } from './theme-v1.js';

export type DocumentBrandSample = 'AT_STANDARD' | 'DE_STANDARD';

const SAMPLES: Record<
  DocumentBrandSample,
  { number: string; country: string }
> = {
  AT_STANDARD: { number: 'RE-2026-0001', country: 'Austria' },
  DE_STANDARD: { number: 'RE-2026-0002', country: 'Germany' },
};
/** The sample is synthetic, so its date is fixed: identical themes give identical pixels. */
const SAMPLE_DATE = '2026-01-01';

/**
 * The synthetic AT/DE sample invoice for an unsaved theme, laid out by the same template
 * that issues documents. Nothing is persisted.
 */
export function createDocumentBrandPreview(
  input: unknown,
  sample: DocumentBrandSample,
  tenantId: string,
  logoPng?: Buffer,
): { document: TypstDocument; warnings: string[]; themeHash: string } {
  const theme = validateDocumentBrandTheme(input);
  const invoice = SAMPLES[sample];
  const warnings = [
    ...(wrapAndEllipsizeDecorativeText(
      theme.headerText,
      HEADER_DECORATIVE_WIDTH_MM,
      HEADER_DECORATIVE_MAX_LINES,
    ).truncated
      ? ['HEADER_TEXT_MAY_BE_CLIPPED']
      : []),
    ...(wrapAndEllipsizeDecorativeText(
      theme.footerText,
      FOOTER_DECORATIVE_WIDTH_MM,
      FOOTER_DECORATIVE_MAX_LINES,
    ).truncated
      ? ['FOOTER_TEXT_MAY_BE_CLIPPED']
      : []),
  ];
  const themeHash = createHash('sha256')
    .update(JSON.stringify(theme))
    .digest('hex');
  return {
    document: {
      snapshot: {
        schema_version: 2,
        tenant_id: tenantId,
        locale: 'en',
        title: invoice.number,
        issued_on: isoDay(SAMPLE_DATE),
        footer: { label: invoice.number, page_numbers: true },
        watermark: null,
        branding: letterheadBranding({
          tokens: {
            primary_color: theme.primaryColor,
            secondary_color: theme.secondaryColor,
            header_band: theme.headerBand,
            footer_band: theme.footerBand,
            header_text: theme.headerText,
            footer_text: theme.footerText,
          },
          logo: logoPng
            ? { sha256: createHash('sha256').update(logoPng).digest('hex') }
            : null,
        }),
        blocks: [
          { type: 'title', text: 'Invoice', aside: invoice.number },
          {
            type: 'text',
            text: `SAMPLE — NOT AN INVOICE\nExample Customer\nSample Street 1\n1010 ${invoice.country}`,
          },
          { type: 'gap', mm: 6 },
          {
            type: 'table',
            columns: [
              { label: 'Description', width_mm: null, align: 'left' },
              { label: 'Net amount', width_mm: 35, align: 'right' },
            ],
            rows: [{ cells: ['Sample workshop service', '€ 1.000,00'] }],
          },
          { type: 'gap', mm: 4 },
          {
            type: 'totals',
            rows: [
              { label: 'Tax', value: '€ 200,00' },
              { label: 'Total', value: '€ 1.200,00', strong: true },
            ],
          },
        ],
      },
      logoPng,
    },
    warnings,
    themeHash,
  };
}
