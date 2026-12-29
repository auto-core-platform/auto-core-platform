import type { SupplierReturnReason } from '@prisma/client';
import type { DisplayLanguage } from '../../common/i18n/display-language.js';
import type { TypstDocument } from '../../pdf-typst/typst-document.js';
import { buildMessageDocument } from '../purchase-mail.shared.js';
import { returnAddressLines } from '../../vendor/vendor-delivery.js';
import type { ReturnRow } from './supplier-return.loader.js';
import { shipQuantity } from './supplier-return.rules.js';

const TEXTS = {
  de: {
    title: 'Rücksendung',
    greeting: (name: string) => `Guten Tag ${name},`,
    intro: 'wir senden Ihnen folgende Ware zurück und bitten um Gutschrift:',
    approval: 'Freigabenummer',
    returnAddress: 'Retourenadresse',
    quantity: 'Menge',
    reason: 'Grund',
    closing: 'Freundliche Grüße',
    reasons: {
      DAMAGED: 'beschädigt',
      WRONG_PART: 'falsches Teil',
      SURPLUS: 'zu viel geliefert',
      NOT_NEEDED: 'nicht benötigt',
      DEFECT: 'defekt',
    },
  },
  en: {
    title: 'Return',
    greeting: (name: string) => `Dear ${name},`,
    intro: 'we are returning the following goods and ask for a credit note:',
    approval: 'Approval number',
    returnAddress: 'Return address',
    quantity: 'Quantity',
    reason: 'Reason',
    closing: 'Kind regards',
    reasons: {
      DAMAGED: 'damaged',
      WRONG_PART: 'wrong part',
      SURPLUS: 'over-delivered',
      NOT_NEEDED: 'not needed',
      DEFECT: 'defective',
    },
  },
} satisfies Record<
  DisplayLanguage,
  { reasons: Record<SupplierReturnReason, string> } & Record<string, unknown>
>;

/** Subject and body of the return: the same words for the e-mail and the slip. */
export function returnText(
  row: ReturnRow,
  buyerName: string,
  language: DisplayLanguage,
): { subject: string; text: string } {
  const t = TEXTS[language];
  const lines = row.lines.flatMap((line) => {
    // Once it left, the slip shows what was in the parcel.
    const units = line.shipped_quantity.gt(0)
      ? line.shipped_quantity
      : shipQuantity(line);
    if (units.lte(0)) return [];
    const part = [line.part_number, line.description].filter(Boolean).join(' ');
    return [
      `- ${part}: ${t.quantity} ${units.toString()}, ${t.reason}: ${t.reasons[line.reason]}`,
    ];
  });
  const subject = `${t.title} ${row.return_number}`;
  const approval = row.approval_number
    ? [`${t.approval}: ${row.approval_number}`]
    : [];
  const addresses = returnAddressLines(row.vendor.extra_addresses).map(
    (address) => `${t.returnAddress}: ${address}`,
  );
  return {
    subject,
    text: [
      t.greeting(row.vendor.name),
      '',
      t.intro,
      ...approval,
      ...addresses,
      '',
      ...lines,
      '',
      t.closing,
      buyerName,
    ].join('\n'),
  };
}

export function buildReturnDocument(
  row: ReturnRow,
  buyerName: string,
  language: DisplayLanguage,
): TypstDocument {
  return buildMessageDocument(
    row.tenant_id,
    language,
    returnText(row, buyerName, language),
  );
}
