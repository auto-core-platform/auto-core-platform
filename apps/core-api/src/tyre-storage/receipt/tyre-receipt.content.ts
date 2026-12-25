import type { DisplayLanguage } from '../../common/i18n/display-language.js';
import { createPdfTranslator } from '../../common/i18n/pdf-i18n.js';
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

/** L4 acknowledgement text in the document language (stored with a signature). */
export function tyreReceiptAcknowledgementText(
  locale: DisplayLanguage,
): string {
  return createPdfTranslator(locale)('tyreReceipt.l4Acknowledgement');
}
