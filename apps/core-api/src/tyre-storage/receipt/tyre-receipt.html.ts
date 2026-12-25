import type { DisplayLanguage } from '../../common/i18n/display-language.js';
import { buildAuthoritativeGermanLegalNoticeHtml } from '../../common/i18n/pdf-legal-notice.js';
import { createPdfTranslator } from '../../common/i18n/pdf-i18n.js';
import {
  buildBasePdfStyles,
  type EscapeHtml,
} from '../../common/pdf/pdf-layout.js';

export type TyreReceiptWheel = {
  position: string;
  tyre: string;
  size: string;
  dot: string;
  lowestTreadMm: number;
};

export type TyreReceiptSignature = {
  signerName: string;
  signedAt: Date;
  acknowledgementText: string;
  /** `data:image/png;base64,…` of the stored signature image. */
  pngDataUrl: string;
};

export type TyreReceiptData = {
  receiptNo: string;
  occurredAt: Date;
  customerName: string;
  vehicle: {
    plate: string | null;
    makeModel: string;
    vin: string | null;
  } | null;
  set: {
    label: string;
    season: string;
    rimType: string | null;
    tyreCount: number;
  };
  wheels: TyreReceiptWheel[];
  conditionNotes: string | null;
  storage: string | null;
  odometerKm: number | null;
  employeeName: string | null;
  signature: TyreReceiptSignature | null;
};

/** Per-tenant parts of the legal texts; v1 has no tenant source, so all drop out. */
export type TyreReceiptTenantTexts = {
  termsApply?: boolean;
  termsUrl?: string | null;
  privacyUrl?: string | null;
};

export const VIENNA_DATE_TIME = (date: Date, locale: DisplayLanguage): string =>
  new Intl.DateTimeFormat(locale === 'de' ? 'de-AT' : 'en-GB', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Europe/Vienna',
  }).format(date);

/** Stored precision (2 decimals), never rounded up past the measured value. */
export function formatTreadMm(value: number, locale: DisplayLanguage): string {
  return new Intl.NumberFormat(locale === 'de' ? 'de-AT' : 'en-GB', {
    minimumFractionDigits: 1,
    maximumFractionDigits: 2,
  }).format(value);
}

export type Translate = (
  key: string,
  options?: Record<string, string>,
) => string;

function field(
  e: EscapeHtml,
  label: string,
  value: string | number | null,
): string {
  return value === null || value === ''
    ? ''
    : `<tr><th>${e(label)}</th><td>${e(value)}</td></tr>`;
}

/** L3 to L6 of the receipt, shared by every rendering of it. */
export function tyreReceiptLegalTexts(
  r: Translate,
  tenantTexts: TyreReceiptTenantTexts = {},
): {
  liability: string;
  liabilityExtra: string;
  gdpr: string;
  noPrices: string;
} {
  const termsUrl = tenantTexts.termsUrl?.trim() || null;
  const privacyUrl = tenantTexts.privacyUrl?.trim() || null;
  const termsApply = tenantTexts.termsApply === true;
  return {
    liability: r('l3Liability', {
      agbClause: termsApply ? r('l3AgbClause') : '',
    }),
    liabilityExtra: [
      termsApply ? r('l3AgbApplies') : '',
      termsUrl ? r('l3AgbUrl', { url: termsUrl }) : '',
    ]
      .filter(Boolean)
      .join(' '),
    gdpr: [
      r('l5Gdpr'),
      privacyUrl ? r('l5PrivacyUrl', { url: privacyUrl }) : '',
      r('l5Rights'),
    ]
      .filter(Boolean)
      .join(' '),
    noPrices: r('l6NoPrices'),
  };
}

function buildLegalSection(
  r: Translate,
  e: EscapeHtml,
  tenantTexts: TyreReceiptTenantTexts,
): string {
  const { liability, liabilityExtra, gdpr, noPrices } = tyreReceiptLegalTexts(
    r,
    tenantTexts,
  );
  return `<div class="section"><div class="section-title">${e(r('legalSection'))}</div>
    <p class="legal">${e(liability)}</p>
    ${liabilityExtra ? `<p class="legal">${e(liabilityExtra)}</p>` : ''}
    <p class="legal">${e(gdpr)}</p>
    <p class="legal"><strong>${e(noPrices)}</strong></p>
  </div>`;
}

function buildWheelsSection(
  data: TyreReceiptData,
  locale: DisplayLanguage,
  r: Translate,
  e: EscapeHtml,
): string {
  if (data.wheels.length === 0) return '';
  const rows = data.wheels
    .map(
      (wheel) => `<tr>
        <td>${e(r(`pos_${wheel.position}`))}</td>
        <td>${e(wheel.tyre)}</td>
        <td>${e(wheel.size)}</td>
        <td>${e(wheel.dot)}</td>
        <td class="num">${e(formatTreadMm(wheel.lowestTreadMm, locale))} mm</td>
      </tr>`,
    )
    .join('');
  return `<div class="section"><div class="section-title">${e(r('wheelsSection'))}</div>
      <table class="grid"><thead><tr>
        <th>${e(r('position'))}</th><th>${e(r('tyre'))}</th><th>${e(r('size'))}</th><th>${e(r('dot'))}</th><th class="num">${e(r('tread'))}</th>
      </tr></thead><tbody>${rows}</tbody></table></div>`;
}

function buildSignatureSection(
  data: TyreReceiptData,
  locale: DisplayLanguage,
  r: Translate,
  e: EscapeHtml,
): string {
  const { signature } = data;
  if (!signature) return '';
  return `<div class="section"><div class="section-title">${e(r('signatureSection'))}</div>
      <table class="kv">${field(e, r('signedBy'), signature.signerName)}${field(e, r('signedAt'), VIENNA_DATE_TIME(signature.signedAt, locale))}</table>
      <img class="signature" alt="" src="${e(signature.pngDataUrl)}" />
      <p class="legal">${e(signature.acknowledgementText)}</p></div>`;
}

function buildVehicleSection(
  data: TyreReceiptData,
  r: Translate,
  e: EscapeHtml,
): string {
  const { vehicle } = data;
  if (!vehicle) return '';
  return `<div class="section"><div class="section-title">${e(r('vehicle'))}</div>
      <table class="kv">${field(e, r('plate'), vehicle.plate)}${field(e, r('makeModel'), vehicle.makeModel)}${field(e, r('vin'), vehicle.vin)}</table></div>`;
}

const RECEIPT_STYLES = `
  h1 { font-size: 22px; margin: 0 0 2px; }
  .subtitle { font-size: 13px; color: #374151; margin-bottom: 14px; }
  table.kv th { width: 34%; text-align: left; font-weight: 600; padding: 3px 8px 3px 0; vertical-align: top; }
  table.kv td { padding: 3px 0; }
  table.grid th, table.grid td { padding: 4px 6px; font-size: 11px; }
  .num { text-align: right; white-space: nowrap; }
  .legal { font-size: 9.5px; color: #374151; margin: 0 0 6px; }
  .signature { display: block; max-width: 260px; max-height: 110px; margin: 8px 0; }
`;

export function buildTyreReceiptHtmlDocument(
  data: TyreReceiptData,
  locale: DisplayLanguage,
  escapeHtml: EscapeHtml,
  tenantTexts: TyreReceiptTenantTexts = {},
): string {
  const t = createPdfTranslator(locale);
  const r: Translate = (key, options) => t(`tyreReceipt.${key}`, options);
  const e = escapeHtml;
  const kv = (label: string, value: string | number | null) =>
    field(e, r(label), value);
  const km = data.odometerKm === null ? null : `${data.odometerKm} km`;

  return `<!DOCTYPE html>
<html lang="${e(r('htmlLang'))}"><head><meta charset="utf-8" />
<style>${buildBasePdfStyles()}${RECEIPT_STYLES}</style></head><body>
  <h1>${e(r('title'))}</h1>
  <div class="subtitle">${e(r('subtitle'))}</div>
  <p class="legal">${e(r('l1Nature'))}</p>
  <div class="section"><table class="kv">
    ${kv('receiptNo', data.receiptNo)}
    ${kv('dateTime', VIENNA_DATE_TIME(data.occurredAt, locale))}
    ${kv('customer', data.customerName)}
  </table></div>
  ${buildVehicleSection(data, r, e)}
  <div class="section"><div class="section-title">${e(r('setSection'))}</div>
    <table class="kv">
      ${kv('setLabel', data.set.label)}
      ${kv('season', r(`season_${data.set.season}`))}
      ${kv('rimType', r(`rim_${data.set.rimType ?? 'UNKNOWN'}`))}
      ${kv('tyreCount', data.set.tyreCount)}
      ${kv('storage', data.storage)}
      ${kv('odometer', km)}
      ${kv('conditionNotes', data.conditionNotes)}
      ${kv('employee', data.employeeName)}
    </table></div>
  ${buildWheelsSection(data, locale, r, e)}
  <p class="legal">${e(r('l2Condition'))}</p>
  ${buildSignatureSection(data, locale, r, e)}
  ${buildLegalSection(r, e, tenantTexts)}
  ${buildAuthoritativeGermanLegalNoticeHtml(locale, e)}
</body></html>`;
}

/** L4 acknowledgement text in the document language (stored with a signature). */
export function tyreReceiptAcknowledgementText(
  locale: DisplayLanguage,
): string {
  return createPdfTranslator(locale)('tyreReceipt.l4Acknowledgement');
}
