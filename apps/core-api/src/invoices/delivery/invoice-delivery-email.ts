import type { DisplayLanguage } from '../../common/i18n/display-language.js';

type Facts = { number: string; sellerName: string };

/** Subject and the default text of the invoice e-mail, in the customer's language. */
export function buildInvoiceEmail(
  { number, sellerName }: Facts,
  language: DisplayLanguage,
): { subject: string; message: string } {
  if (language === 'en') {
    return {
      subject: `Your invoice ${number} from ${sellerName}`,
      message: [
        'Hello,',
        '',
        `please find invoice ${number} attached.`,
        '',
        'Kind regards',
        sellerName,
      ].join('\n'),
    };
  }
  return {
    subject: `Ihre Rechnung ${number} von ${sellerName}`,
    message: [
      'Guten Tag,',
      '',
      `anbei erhalten Sie die Rechnung ${number}.`,
      '',
      'Freundliche Grüße',
      sellerName,
    ].join('\n'),
  };
}
