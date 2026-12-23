import {
  buildPdfFooterPageNumbersHtml,
  escapeHtml,
} from '../../common/pdf/pdf-layout.js';
import { buildAuthoritativeGermanLegalNoticeHtml } from '../../common/i18n/pdf-legal-notice.js';
import { resolveDocumentLanguage } from '../../common/i18n/locale-resolution.js';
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
} from './kaufvertrag-pdf.content.js';
import type { KaufvertragSnapshot } from './kaufvertrag-snapshot.js';

type KaufvertragLayoutOptions = {
  fontFaceCss: string;
};

function partyHtml(lines: string[]): string {
  const [name = '', ...rest] = lines;
  return [`<strong>${escapeHtml(name)}</strong>`, ...rest.map(escapeHtml)].join(
    '<br>',
  );
}

function warrantySection(snapshot: KaufvertragSnapshot): string {
  const { heading, paragraphs, presumption } =
    kaufvertragWarrantyText(snapshot);
  const note = presumption
    ? `
        <aside class="research-note">
          <strong>${presumption.heading}</strong>
          ${presumption.text}
        </aside>`
    : '';

  return `
      <section class="warranty">
        <h2>${heading}</h2>
        ${paragraphs.map((paragraph) => `<p>${paragraph}</p>`).join('\n        ')}
        ${note}
      </section>`;
}

function garantieSection(snapshot: KaufvertragSnapshot): string {
  const { garantie } = snapshot;
  if (!garantie) return '';
  return `
      <section class="garantie">
        <h2>${KAUFVERTRAG_GARANTIE_HEADING}</h2>
        <p class="garantie-label">${KAUFVERTRAG_GARANTIE_NOTE}</p>
        <p>${kaufvertragGarantieDuration(garantie.duration_months)}</p>
        ${garantie.terms ? `<p class="garantie-terms">${escapeHtml(garantie.terms)}</p>` : ''}
      </section>`;
}

export function buildKaufvertragHtmlDocument(
  snapshot: KaufvertragSnapshot,
  options: KaufvertragLayoutOptions,
): string {
  const { sale } = snapshot;
  const { primary, secondary } = kaufvertragColors(snapshot);
  const documentLocale = resolveDocumentLanguage(snapshot);
  const { t, label } = kaufvertragWording(snapshot);
  const legalNotice = t
    ? buildAuthoritativeGermanLegalNoticeHtml(documentLocale)
    : '';
  const vehicleRows = kaufvertragVehicleRows(snapshot, label)
    .map(
      (row, index, rows) =>
        `<tr><td class="k">${escapeHtml(row.label)}</td><td${index === rows.length - 1 ? ' class="price"' : ''}>${escapeHtml(row.value)}</td></tr>`,
    )
    .join('\n      ');

  return `<!doctype html>
<html lang="${label('htmlLang')}">
<head>
  <meta charset="utf-8">
  <style>
    ${options.fontFaceCss}
    :root { --primary: ${primary}; --secondary: ${secondary}; }
    body { font-family: 'ACP Sans', 'Noto Sans', sans-serif; color: #0f172a; font-size: 10pt; line-height: 1.45; margin: 0; }
    h1 { font-size: 16pt; margin: 0 0 4px; color: var(--primary); }
    h2 { font-size: 11pt; margin: 0 0 6px; color: var(--primary); border-bottom: 1px solid #cbd5e1; padding-bottom: 3px; }
    .meta { color: #475569; margin: 0 0 12px; }
    .parties { display: flex; gap: 16px; }
    .parties > div { flex: 1; }
    section, .research-note, .garantie, .signatures { break-inside: avoid; }
    section { margin-top: 12px; }
    table.vehicle { width: 100%; border-collapse: collapse; }
    table.vehicle td { padding: 2px 4px; border-bottom: 1px solid #e2e8f0; vertical-align: top; }
    table.vehicle td.k { color: #475569; width: 32%; }
    .price { font-weight: 700; }
    .research-note { margin-top: 8px; padding: 8px 10px; border-left: 3px solid #94a3b8; background: #f1f5f9; font-size: 9pt; }
    .garantie { margin-top: 12px; padding: 8px 12px; border: 1.5px dashed var(--secondary); border-radius: 4px; background: #f8fafc; }
    .garantie-label { font-style: italic; color: #475569; margin: 0 0 4px; }
    .garantie-terms { white-space: pre-line; margin: 6px 0 0; }
    .signatures { display: flex; justify-content: space-between; margin-top: 28px; }
    .signature { width: 42%; border-top: 1px solid #0f172a; padding-top: 4px; }
  </style>
</head>
<body>
  ${legalNotice}
  <h1>${escapeHtml(label('titleFull'))}</h1>
  <p class="meta">
    ${escapeHtml(label('contractNumberLabel'))} ${escapeHtml(sale.sale_number)} · ${escapeHtml(label('contractDateLabel'))} ${formatDeDay(sale.contract_concluded_at)} · ${escapeHtml(label('handoverLabel'))} ${formatDeDay(sale.handed_over_at)}
  </p>

  <div class="parties">
    <div>
      <h2>${escapeHtml(label('sellerHeading'))}</h2>
      <p>${partyHtml(kaufvertragSellerLines(snapshot, t))}</p>
    </div>
    <div>
      <h2>${escapeHtml(label('buyerHeading'))}</h2>
      <p>${partyHtml(kaufvertragBuyerLines(snapshot, t))}</p>
    </div>
  </div>

  <section>
    <h2>${escapeHtml(label('vehicleHeading'))}</h2>
    <table class="vehicle">
      ${vehicleRows}
    </table>
  </section>

  ${warrantySection(snapshot)}
  ${garantieSection(snapshot)}

  <div class="signatures">
    <div class="signature">${escapeHtml(label('signatureSeller'))}</div>
    <div class="signature">${escapeHtml(label('signatureBuyer'))}</div>
  </div>
</body>
</html>`;
}

export function buildKaufvertragHeaderTemplate(
  snapshot: KaufvertragSnapshot,
  logoDataUrl: string | null,
  fontFaceCss: string,
): string {
  const logo = logoDataUrl
    ? `<img src="${escapeHtml(logoDataUrl)}" style="max-height:28px;">`
    : '';
  return `<style>${fontFaceCss}</style>
<div style="font-family:'ACP Sans','Noto Sans',sans-serif;font-size:8pt;color:#475569;width:100%;padding:0 16mm;display:flex;justify-content:space-between;align-items:center;">
  <span>${logo}</span>
  <span>${escapeHtml(snapshot.seller.name)}</span>
</div>`;
}

export function buildKaufvertragFooterTemplate(
  snapshot: KaufvertragSnapshot,
  fontFaceCss: string,
): string {
  return `<style>${fontFaceCss}</style>
<div style="font-family:'ACP Sans','Noto Sans',sans-serif;font-size:8pt;color:#475569;width:100%;padding:0 16mm;display:flex;justify-content:space-between;">
  <span>${escapeHtml(snapshot.seller.name)} · Vertrag ${escapeHtml(snapshot.sale.sale_number)}</span>
  <span>${buildPdfFooterPageNumbersHtml(resolveDocumentLanguage(snapshot))}</span>
</div>`;
}
