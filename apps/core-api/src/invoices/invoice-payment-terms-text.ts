import type { DisplayLanguage } from '../common/i18n/display-language.js';

export const IMMEDIATE_PAYMENT_TERMS_TEXT: Record<DisplayLanguage, string> = {
  de: 'Zahlbar sofort ohne Abzug.',
  en: 'Payable immediately without deduction.',
};

const STANDARD_TEXT: Record<DisplayLanguage, (days: number) => string> = {
  de: (days) =>
    `Zahlbar innerhalb von ${days} ${days === 1 ? 'Tag' : 'Tagen'} ohne Abzug.`,
  en: (days) =>
    `Payable within ${days} ${days === 1 ? 'day' : 'days'} without deduction.`,
};

/** AUT-3404: stands for the payment term in an own text. */
const DAYS_PLACEHOLDER = /\{(?:tage|days)\}/gi;

export function standardPaymentTermsText(
  days: number,
  documentLocale: DisplayLanguage,
): string {
  return days === 0
    ? IMMEDIATE_PAYMENT_TERMS_TEXT[documentLocale]
    : STANDARD_TEXT[documentLocale](days);
}

export function fillPaymentTermsDays(text: string, days: number): string {
  return text.replace(DAYS_PLACEHOLDER, String(days));
}
