import type { DisplayLanguage } from '../common/i18n/display-language.js';

type Facts = {
  number: string;
  creditNote: boolean;
  sellerName: string;
};

export function buildEInvoiceEmail(
  { number, creditNote, sellerName }: Facts,
  language: DisplayLanguage,
): { subject: string; text: string } {
  if (language === 'en') {
    const label = creditNote ? 'credit note' : 'invoice';
    return {
      subject: `Your ${label} ${number} from ${sellerName}`,
      text: [
        'Hello,',
        '',
        `please find the e-${label} ${number} attached.`,
        '',
        'Kind regards',
        sellerName,
      ].join('\n'),
    };
  }
  const label = creditNote ? 'Gutschrift' : 'Rechnung';
  return {
    subject: `Ihre ${label} ${number} von ${sellerName}`,
    text: [
      'Guten Tag,',
      '',
      `anbei erhalten Sie die E-${label} ${number}.`,
      '',
      'Freundliche Grüße',
      sellerName,
    ].join('\n'),
  };
}
