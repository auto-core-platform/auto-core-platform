/**
 * The reminder / dunning letter as Typst blocks, built only from the frozen notice snapshot and its frozen logo.
 * No interest line and no VAT: fees are not taxable and the letter is the fee document (AUT-1084).
 */
import { createDocumentNumberFormatter } from '../../../../common/format/document-number-format.js';
import { formatDocumentDate } from '../../../../common/format/document-format.js';
import { DEFAULT_FORMAT_LOCALE } from '../../../../common/i18n/display-language.js';
import { createPdfTranslator } from '../../../../common/i18n/pdf-i18n.js';
import { buildRecipientName } from '../../../../customer/customer-salutation.js';
import { formatAddressCountry } from '../../../../invoices/format-address-country.js';
import {
  letterheadBranding,
  plainBranding,
  type TypstBlock,
  type TypstDocument,
  type TypstField,
} from '../../../../pdf-typst/typst-document.js';
import type { DunningNoticeSnapshot } from '../dunning-notice.snapshot.js';

type Translate = ReturnType<typeof createPdfTranslator>;

type Parts = {
  snapshot: DunningNoticeSnapshot;
  t: Translate;
  money: (value: string) => string;
  day: (value: string) => string;
};

const field = (label: string, value: string): TypstField => ({
  label: `${label}:`,
  value,
});

const text = (lines: (string | null | undefined)[]): TypstBlock[] => {
  const present = lines.filter((line): line is string => Boolean(line));
  return present.length ? [{ type: 'text', text: present.join('\n') }] : [];
};

const labelled = (label: string, value: string | null) =>
  value ? `${label}: ${value}` : null;

const zipCity = (zip: string | null, city: string | null) =>
  [zip, city].filter(Boolean).join(' ');

function senderBlocks({ snapshot, t }: Parts): TypstBlock[] {
  const { seller } = snapshot;
  const registration = [seller.registration_court, seller.registration_number]
    .filter(Boolean)
    .join(', ');
  return [
    { type: 'text', text: seller.name, style: 'strong' },
    ...text([
      seller.address_street,
      seller.address_line2,
      zipCity(seller.address_zip, seller.address_city),
      labelled(t('dunning.phoneLabel'), seller.phone),
      labelled(t('dunning.emailLabel'), seller.email),
      seller.registration_number
        ? labelled(t('dunning.registrationLabel'), registration)
        : null,
      seller.representatives,
    ]),
  ];
}

function metaBlock({ snapshot, t, day }: Parts): TypstBlock {
  return {
    type: 'fields',
    align: 'right',
    rows: [
      field(t('dunning.numberLabel'), snapshot.notice_number),
      field(t('dunning.dateLabel'), day(snapshot.notice_date)),
      field(t('dunning.newDeadlineLabel'), day(snapshot.new_deadline)),
    ],
  };
}

function recipientBlocks({ snapshot, t }: Parts): TypstBlock[] {
  const { customer, seller, language } = snapshot;
  return [
    { type: 'section', text: t('dunning.recipientLabel') },
    {
      type: 'text',
      text: buildRecipientName(customer, language),
      style: 'strong',
    },
    ...text([
      customer.address_street,
      zipCity(customer.address_zip, customer.address_city),
      formatAddressCountry(
        customer.address_country,
        seller.country_iso,
        language,
      ),
    ]),
  ];
}

function invoiceTable({ snapshot, t, money, day }: Parts): TypstBlock {
  return {
    type: 'table',
    columns: [
      {
        label: t('dunning.invoiceNumberHeader'),
        width_mm: null,
        align: 'left',
      },
      { label: t('dunning.invoiceDateHeader'), width_mm: 32, align: 'right' },
      { label: t('dunning.dueDateHeader'), width_mm: 28, align: 'right' },
      { label: t('dunning.outstandingHeader'), width_mm: 34, align: 'right' },
    ],
    rows: snapshot.positions.map((position) => ({
      cells: [
        position.invoice_number ?? '',
        day(position.invoice_date),
        day(position.due_date),
        money(position.outstanding),
      ],
    })),
  };
}

/** Level 0 is a reminder and never shows a fee. */
const shownFee = (snapshot: DunningNoticeSnapshot): string | null =>
  snapshot.level > 0 ? snapshot.fee : null;

const amountDue = (snapshot: DunningNoticeSnapshot): string =>
  shownFee(snapshot) ? snapshot.total : snapshot.outstanding_total;

function totalsBlock({ snapshot, t, money }: Parts): TypstBlock {
  const fee = shownFee(snapshot);
  return {
    type: 'totals',
    rows: [
      field(
        t('dunning.outstandingTotalLabel'),
        money(snapshot.outstanding_total),
      ),
      ...(fee ? [field(t('dunning.feeLabel'), money(fee))] : []),
      {
        ...field(t('dunning.totalLabel'), money(amountDue(snapshot))),
        strong: true,
      },
    ],
  };
}

/** All invoice numbers, so the bank reconciliation can match the incoming payment. */
export const dunningPaymentReference = (
  snapshot: DunningNoticeSnapshot,
): string =>
  snapshot.positions
    .map((position) => position.invoice_number)
    .filter(Boolean)
    .join(', ');

function paymentBlocks({ snapshot, t }: Parts): TypstBlock[] {
  const { seller } = snapshot;
  const optional = (label: string, value: string | null) =>
    value ? [field(label, value)] : [];
  return [
    { type: 'section', text: t('dunning.paymentTitle') },
    {
      type: 'fields',
      rows: [
        field(t('dunning.payeeLabel'), seller.name),
        ...optional(t('dunning.bankLabel'), seller.bank_name),
        ...optional(t('dunning.ibanLabel'), seller.iban),
        ...optional(t('dunning.bicLabel'), seller.bic),
        field(t('dunning.referenceLabel'), dunningPaymentReference(snapshot)),
      ],
    },
  ];
}

function objectionContact({ snapshot, t }: Parts): string {
  const { name, phone, email } = snapshot.seller;
  return [
    name,
    labelled(t('dunning.phoneLabel'), phone),
    labelled(t('dunning.emailLabel'), email),
  ]
    .filter(Boolean)
    .join(', ');
}

/** The configured text of the level wins; without one the neutral default is printed. */
function introText({ snapshot, t }: Parts): string {
  if (snapshot.text.trim()) return snapshot.text;
  return t(snapshot.level > 0 ? 'dunning.introLevel' : 'dunning.intro0');
}

export const dunningTitle = (level: number, t: Translate): string =>
  level > 0 ? t('dunning.titleLevel', { level }) : t('dunning.title0');

function createParts(snapshot: DunningNoticeSnapshot): Parts {
  const numbers = createDocumentNumberFormatter(DEFAULT_FORMAT_LOCALE);
  return {
    snapshot,
    t: createPdfTranslator(snapshot.language),
    money: (value) => numbers.formatAmount(value),
    day: (value) =>
      formatDocumentDate(`${value}T00:00:00.000Z`, DEFAULT_FORMAT_LOCALE),
  };
}

export function buildDunningNoticeDocument(
  snapshot: DunningNoticeSnapshot,
  options: { tenantId: string; logoPng?: Buffer },
): TypstDocument {
  const parts = createParts(snapshot);
  const { t, money, day } = parts;
  const title = dunningTitle(snapshot.level, t);
  const blocks: TypstBlock[] = [
    {
      type: 'columns',
      columns: [senderBlocks(parts), [metaBlock(parts)]],
      widths: [1, 1],
    },
    ...recipientBlocks(parts),
    { type: 'title', text: title, aside: snapshot.notice_number },
    { type: 'text', text: introText(parts) },
    invoiceTable(parts),
    totalsBlock(parts),
    { type: 'gap', mm: 3 },
    {
      type: 'text',
      text: t('dunning.deadline', {
        total: money(amountDue(snapshot)),
        deadline: day(snapshot.new_deadline),
      }),
      style: 'strong',
    },
    { type: 'keep', blocks: paymentBlocks(parts) },
    { type: 'gap', mm: 3 },
    { type: 'text', text: t('dunning.alreadyPaid') },
    {
      type: 'text',
      text: t('dunning.objections', { contact: objectionContact(parts) }),
    },
  ];
  const branding =
    'tokens' in snapshot.branding
      ? letterheadBranding(snapshot.branding)
      : plainBranding();
  const label = `${title} ${snapshot.notice_number}`;
  return {
    snapshot: {
      schema_version: 2,
      tenant_id: options.tenantId,
      locale: snapshot.language,
      title: label,
      issued_on: snapshot.notice_date,
      footer: { label, page_numbers: true },
      watermark: null,
      branding,
      blocks,
    },
    logoPng: options.logoPng,
    // The text was frozen at approval, so it prints with a substitute instead of failing.
    substituteUnsupported: true,
  };
}
