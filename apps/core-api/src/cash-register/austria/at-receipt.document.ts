/**
 * AUT-4499: the Austrian register receipt, always German. Signed: the provider's register number,
 * receipt number and time. Without a signature: ACP's number and time and the failure note instead.
 */
import { resolveCountryPack } from '../../common/country-pack/country-pack.registry.js';
import type {
  TypstBlock,
  TypstDocument,
} from '../../pdf-typst/typst-document.js';
import type { ReceiptSnapshot } from '../payment/receipt-snapshot.js';
import {
  amountBlocks,
  companyLines,
  line,
  qrImage,
  RECEIPT_TEXTS,
  receiptDocument,
  strong,
} from '../payment/register-receipt.document.js';
import { AT_SIGNATURE_FAILED_TEXT } from '../payment/register-payment.view.js';
import { ZERO_RECEIPT_TEXT, type AtSignedReceipt } from './at-sign-body.js';

export type AtReceiptInput = {
  number: number;
  snapshot: ReceiptSnapshot;
  /** `null` while the receipt waits to be signed. */
  signed: AtSignedReceipt | null;
  endedAt: Date;
  copy: boolean;
  format: 'THERMAL' | 'A4';
  /** PNG of the provider's QR code, or of the failure note. */
  qrCode: Buffer | null;
};

const { timeZone } = resolveCountryPack('AT');

function dateTime(value: Date): string {
  return new Intl.DateTimeFormat('de-AT', {
    timeZone,
    dateStyle: 'medium',
    timeStyle: 'medium',
  }).format(value);
}

function kind(snapshot: ReceiptSnapshot): string {
  if (snapshot.zeroReceipt) return ZERO_RECEIPT_TEXT;
  return snapshot.correction ? RECEIPT_TEXTS.cancellation : RECEIPT_TEXTS.title;
}

function numberRows({ signed, number, endedAt }: AtReceiptInput) {
  if (!signed) {
    return [
      { label: 'ACP-Nr.', value: `${number}` },
      { label: 'Datum und Zeit', value: dateTime(endedAt) },
    ];
  }
  return [
    { label: 'Kasse', value: `${signed.cash_register_serial_number ?? ''}` },
    { label: 'Beleg Nr.', value: `${signed.receipt_number ?? ''}` },
    {
      label: 'Datum und Zeit',
      value: dateTime(
        signed.time_signature
          ? new Date(signed.time_signature * 1000)
          : endedAt,
      ),
    },
  ];
}

export function buildAtReceiptDocument(
  tenantId: string,
  input: AtReceiptInput,
): TypstDocument {
  const { snapshot, signed } = input;
  const { correction, paper } = snapshot;
  // Without a signature, or with the provider's substitute one.
  const failed = !signed || signed.signed === false;
  const blocks: TypstBlock[] = [
    line(companyLines(snapshot.company, 'UID-Nummer')),
    { type: 'title', text: kind(snapshot) },
    ...(snapshot.env === 'TEST' ? [strong(RECEIPT_TEXTS.test)] : []),
    ...(input.copy ? [strong(RECEIPT_TEXTS.copy)] : []),
    ...(failed ? [strong(AT_SIGNATURE_FAILED_TEXT)] : []),
    ...(correction
      ? [
          line(
            `Storno zu Nr. ${correction.number}\nGrund: ${correction.reason}`,
          ),
        ]
      : []),
    ...(paper
      ? [
          line(
            `Nacherfassung zum Papierbeleg ${paper.number} vom ${dateTime(new Date(paper.time))}`,
          ),
        ]
      : []),
    { type: 'fields', rows: numberRows(input) },
    ...amountBlocks(input),
    ...(input.qrCode ? [qrImage] : []),
  ];
  return receiptDocument(
    tenantId,
    { ...input, title: `${kind(snapshot)} ${input.number}` },
    blocks,
  );
}
