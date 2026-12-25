import {
  buildBasePdfStyles,
  type EscapeHtml,
} from '../common/pdf/pdf-layout.js';
import {
  FOOTER_DECORATIVE_MAX_LINES,
  FOOTER_DECORATIVE_WIDTH_MM,
  HEADER_DECORATIVE_MAX_LINES,
  HEADER_DECORATIVE_WIDTH_MM,
  wrapAndEllipsizeDecorativeText,
} from '../document-branding/decorative-text-layout.js';
import type { TFunction } from 'i18next';
import type { WorkshopEstimateSnapshot } from './workshop-estimate-snapshot.js';
import { buildAuthoritativeGermanLegalNoticeHtml } from '../common/i18n/pdf-legal-notice.js';
import { resolveDocumentLanguage } from '../common/i18n/locale-resolution.js';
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

export { formatEstimateMoney } from './workshop-estimate-pdf.content.js';

const DEFAULT_COLOR = '#111827';
const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;

/** Branding colours come from the frozen snapshot. Only a six-digit hex value reaches the CSS. */
function safeColor(value: string | undefined): string {
  return value && HEX_COLOR.test(value) ? value : DEFAULT_COLOR;
}

function bandColor(
  band: 'none' | 'primary' | 'secondary',
  tokens: { primary_color: string; secondary_color: string },
): string {
  if (band === 'primary') return safeColor(tokens.primary_color);
  if (band === 'secondary') return safeColor(tokens.secondary_color);
  return 'transparent';
}

function buildWorkshopEstimateStyles(primary: string): string {
  return `
  body { font-family: 'ACP Sans', sans-serif; color: #111827; }
  h1 { font-size: 22px; margin: 0; letter-spacing: 0.2px; color: ${primary}; }
  .header { display: flex; justify-content: space-between; align-items: baseline; margin-bottom: 16px; }
  .header .muted { color: #6b7280; font-size: 12px; }

  .meta { width: 100%; margin: 0 0 16px; }
  .meta td { padding: 3px 0; font-size: 11px; border: 0; }
  .meta td:first-child { color: #6b7280; width: 32%; }

  .parties { display: flex; gap: 20px; margin-bottom: 16px; }
  .party { flex: 1; font-size: 11px; line-height: 1.45; break-inside: avoid; }
  .party-title { font-size: 10px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.4px; color: ${primary}; margin-bottom: 4px; }

  table.items { margin: 12px 0; table-layout: fixed; }
  table.items th { padding: 8px 6px; font-size: 10px; font-weight: 700; color: #374151; background: #f9fafb; text-align: left; }
  table.items th.num, table.items td.num { text-align: right; }
  table.items td { padding: 8px 6px; font-size: 11px; vertical-align: top; word-break: break-word; }
  .num { text-align: right; white-space: nowrap; }
  .kind { display: block; font-size: 9px; color: #6b7280; }

  .totals { margin-left: auto; width: 260px; break-inside: avoid; }
  .total-row { display: flex; justify-content: space-between; padding: 4px 0; font-size: 11px; }
  .total-row.grand { font-weight: 800; font-size: 13px; border-top: 1px solid #d1d5db; margin-top: 6px; padding-top: 8px; }

  table.tax-breakdown { margin: 12px 0 0 auto; width: 380px; break-inside: avoid; table-layout: fixed; }
  table.tax-breakdown th { padding: 4px 6px; font-size: 10px; color: #374151; background: #f9fafb; text-align: right; }
  table.tax-breakdown td { padding: 4px 6px; font-size: 10px; text-align: right; }

  .legal { margin-top: 22px; font-size: 10px; color: #374151; break-inside: avoid; }
  .legal p { margin: 0 0 6px; }
`;
}

function buildTitleSection(
  snapshot: WorkshopEstimateSnapshot,
  escape: EscapeHtml,
  t: TFunction | null,
): string {
  const { title, versionLine } = estimateTitle(snapshot, t);
  return `
  <div class="header">
    <h1>${escape(title)}</h1>
    <div class="muted">${escape(versionLine)}</div>
  </div>`;
}

function buildMetaSection(
  snapshot: WorkshopEstimateSnapshot,
  escape: EscapeHtml,
  t: TFunction | null,
): string {
  const rows = estimateMetaRows(snapshot, t)
    .map(
      (row) =>
        `<tr><td>${escape(row.label)}</td><td>${escape(row.value)}</td></tr>`,
    )
    .join('\n    ');
  return `
  <table class="meta">
    ${rows}
  </table>`;
}

function buildPartiesSection(
  snapshot: WorkshopEstimateSnapshot,
  escape: EscapeHtml,
  t: TFunction | null,
): string {
  const parties = estimateParties(snapshot, t)
    .map(
      (party) => `
    <div class="party">
      <div class="party-title">${escape(party.title)}</div>
      ${party.lines.map((line) => `<div>${escape(line)}</div>`).join('')}
    </div>`,
    )
    .join('');
  return `
  <div class="parties">${parties}
  </div>`;
}

function buildLinesSection(
  snapshot: WorkshopEstimateSnapshot,
  escape: EscapeHtml,
  t: TFunction | null,
): string {
  const grossDisplay = snapshot.document.price_display === 'GROSS';
  const headerRow = estimateLineHeaders(snapshot, t)
    .map(
      (header, index) =>
        `<th${index >= 2 ? ' class="num"' : ''}>${escape(header)}</th>`,
    )
    .join('');
  const bodyRows = snapshot.lines
    .map((line) => {
      const values = estimateLineValues(
        line,
        grossDisplay,
        t,
        snapshot.hide_parts_discount,
      );
      const figures = values.figures
        .map((figure) => `<td class="num">${escape(figure)}</td>`)
        .join('');
      return `<tr><td>${escape(values.itemNo)}</td><td><span class="kind">${escape(values.kind)}</span>${escape(values.description)}</td>${figures}</tr>`;
    })
    .join('');
  const widths = grossDisplay
    ? ['12%', '', '10%', '8%', '16%']
    : ['12%', '', '10%', '16%', '8%', '16%'];
  const colgroup = widths
    .map((width) => (width ? `<col style="width: ${width}">` : '<col>'))
    .join('');
  return `
  <table class="items">
    <colgroup>${colgroup}</colgroup>
    <thead><tr>${headerRow}</tr></thead>
    <tbody>${bodyRows}</tbody>
  </table>`;
}

function buildTotalsSection(
  snapshot: WorkshopEstimateSnapshot,
  escape: EscapeHtml,
  t: TFunction | null,
): string {
  const rows = estimateTotalRows(snapshot, t)
    .map(
      (row) =>
        `<div class="total-row${row.strong ? ' grand' : ''}"><span>${escape(row.label)}</span><span>${escape(row.value)}</span></div>`,
    )
    .join('\n    ');
  return `
  <div class="totals">
    ${rows}
  </div>`;
}

function buildTaxBreakdownSection(
  snapshot: WorkshopEstimateSnapshot,
  escape: EscapeHtml,
  t: TFunction | null,
): string {
  const breakdown = estimateTaxBreakdown(snapshot, t);
  if (breakdown.rows.length === 0) return '';
  const cells = (values: string[], tag: 'th' | 'td') =>
    values.map((value) => `<${tag}>${escape(value)}</${tag}>`).join('');
  return `
  <table class="tax-breakdown">
    <thead><tr>${cells(breakdown.headers, 'th')}</tr></thead>
    <tbody>${breakdown.rows
      .map(
        (row) => `<tr>
      ${row.map((value) => `<td>${escape(value)}</td>`).join('\n      ')}
    </tr>`,
      )
      .join('')}</tbody>
  </table>`;
}

/** The legal paragraphs are the frozen text of the version (kv-legal-de-v1), printed as stored. */
function buildLegalSection(
  snapshot: WorkshopEstimateSnapshot,
  escape: EscapeHtml,
): string {
  const paragraphs = snapshot.legal.paragraphs
    .map((paragraph) => `<p>${escape(paragraph)}</p>`)
    .join('');
  return `<div class="legal">${paragraphs}</div>`;
}

/** Full document for the body pages. The branded header and footer are separate templates. */
const PREVIEW_PAGE_CLASS = 'preview-page';
const DRAFT_WATERMARK_STYLE = `.draft-watermark{position:fixed;top:45%;left:0;right:0;text-align:center;transform:rotate(-30deg);font-size:96pt;font-weight:700;letter-spacing:8pt;color:rgba(160,160,160,.28);pointer-events:none;z-index:1000}`;

/** Repeats on every printed page, so an unsent preview can never pass for the frozen document. */
function buildDraftWatermark(documentLocale: string): string {
  const text = documentLocale === 'en' ? 'DRAFT' : 'ENTWURF';
  return `<div class="draft-watermark" aria-hidden="true">${text}</div>`;
}

export function buildWorkshopEstimateHtmlDocument(
  snapshot: WorkshopEstimateSnapshot,
  fontFaceCss: string,
  escape: EscapeHtml,
  options: { draftWatermark?: boolean } = {},
): string {
  const primary = safeColor(snapshot.branding.tokens.primary_color);
  const documentLocale = resolveDocumentLanguage(snapshot);
  const t = resolveEstimatePdfTranslator(snapshot);
  const legalNotice = buildAuthoritativeGermanLegalNoticeHtml(documentLocale);
  const htmlLang = t
    ? t('estimate.htmlLang')
    : documentLocale === 'en'
      ? 'en'
      : 'de-AT';
  return `<!doctype html>
<html lang="${htmlLang}">
<head>
<meta charset="utf-8" />
<style>
${fontFaceCss}
${buildBasePdfStyles()}
${buildWorkshopEstimateStyles(primary)}
${options.draftWatermark ? DRAFT_WATERMARK_STYLE : ''}
</style>
</head>
<body>
${options.draftWatermark ? buildDraftWatermark(documentLocale) : ''}
${buildTitleSection(snapshot, escape, t)}
${buildMetaSection(snapshot, escape, t)}
${buildPartiesSection(snapshot, escape, t)}
${buildLinesSection(snapshot, escape, t)}
${buildTotalsSection(snapshot, escape, t)}
${buildTaxBreakdownSection(snapshot, escape, t)}
${legalNotice}
${buildLegalSection(snapshot, escape)}
</body>
</html>`;
}

/**
 * The draft as the customer will see it, as one self-contained page for a sandboxed frame: the same body as the
 * PDF, with the page header and footer around it and the draft watermark on top. Nothing is rendered by Chromium.
 */
export function buildWorkshopEstimateHtmlPreview(
  snapshot: WorkshopEstimateSnapshot,
  logoDataUrl: string | null,
  fontFaceCss: string,
  escape: EscapeHtml,
): string {
  const document = buildWorkshopEstimateHtmlDocument(
    snapshot,
    fontFaceCss,
    escape,
    { draftWatermark: true },
  );
  // The document head already carries the fonts, so the header and footer fragments need not repeat them.
  const header = buildWorkshopEstimateHeaderTemplate(
    snapshot,
    logoDataUrl,
    escape,
  );
  const footer = buildWorkshopEstimateFooterTemplate(snapshot, escape).replace(
    / · <span class="pageNumber"><\/span> \/ <span class="totalPages"><\/span>/,
    '',
  );
  // The PDF prints the body inside 16mm page margins. The bands keep the full width, the content gets the margin.
  return document
    .replace(
      '</head>',
      `<style>html,body{background:#fff}.${PREVIEW_PAGE_CLASS}{padding:0 16mm}</style></head>`,
    )
    .replace(
      /<body>\n/,
      `<body>\n${header}\n<main class="${PREVIEW_PAGE_CLASS}">\n`,
    )
    .replace('</body>', `</main>\n${footer}\n</body>`);
}

/** Page header on every page: frozen band, logo (when pinned) and the header text. */
export function buildWorkshopEstimateHeaderTemplate(
  snapshot: WorkshopEstimateSnapshot,
  logoDataUrl: string | null,
  escape: EscapeHtml,
  fontFaceCss = '',
): string {
  const { tokens } = snapshot.branding;
  const headerText = wrapAndEllipsizeDecorativeText(
    tokens.header_text,
    HEADER_DECORATIVE_WIDTH_MM,
    HEADER_DECORATIVE_MAX_LINES,
  )
    .lines.map(
      (line) =>
        `<span style="display:block;white-space:nowrap">${escape(line)}</span>`,
    )
    .join('');
  return `<style>${fontFaceCss}</style><div style="width:100%;height:32mm;padding:3mm 16mm 0;box-sizing:border-box;font-family:'ACP Sans',sans-serif;">
    <div style="height:3mm;background:${bandColor(tokens.header_band, tokens)};-webkit-print-color-adjust:exact;print-color-adjust:exact;margin:0 -16mm 2mm"></div>
    <div style="height:18mm;display:flex;align-items:center;justify-content:space-between;gap:8mm;">
      ${logoDataUrl ? `<img alt="" src="${escape(logoDataUrl)}" style="width:45mm;height:18mm;object-fit:contain;object-position:left center" />` : '<span></span>'}
      <span style="display:block;max-width:${HEADER_DECORATIVE_WIDTH_MM}mm;max-height:16mm;overflow:hidden;text-align:right;color:${safeColor(tokens.primary_color)};font-size:9pt;line-height:1.2">${headerText}</span>
    </div>
  </div>`;
}

/** Page footer on every page: frozen footer band, footer text, estimate number and version, and page numbers. */
export function buildWorkshopEstimateFooterTemplate(
  snapshot: WorkshopEstimateSnapshot,
  escape: EscapeHtml,
  fontFaceCss = '',
): string {
  const { tokens } = snapshot.branding;
  const footerText =
    wrapAndEllipsizeDecorativeText(
      tokens.footer_text,
      FOOTER_DECORATIVE_WIDTH_MM,
      FOOTER_DECORATIVE_MAX_LINES,
    ).lines[0] ?? '';
  const label = estimateFooterLabel(snapshot);
  return `<style>${fontFaceCss}</style><div style="width:100%;height:28mm;padding:0 16mm 4mm;box-sizing:border-box;font-family:'ACP Sans',sans-serif;font-size:8pt;color:#6b7280;">
    <div style="height:3mm;background:${bandColor(tokens.footer_band, tokens)};-webkit-print-color-adjust:exact;print-color-adjust:exact;margin:0 -16mm 2mm"></div>
    <div style="display:flex;justify-content:space-between;align-items:center;gap:8mm;max-height:16mm;overflow:hidden">
      <span style="max-width:${FOOTER_DECORATIVE_WIDTH_MM}mm;overflow:hidden;white-space:nowrap;font-size:9pt">${escape(footerText)}</span>
      <span>${escape(label)} · <span class="pageNumber"></span> / <span class="totalPages"></span></span>
    </div>
  </div>`;
}
