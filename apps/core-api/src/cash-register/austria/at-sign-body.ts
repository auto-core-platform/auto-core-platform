import { resolveCountryPack } from '../../common/country-pack/country-pack.registry.js';
import type { ReceiptSnapshot } from '../payment/receipt-snapshot.js';

/** The request SIGN AT gets for one movement; frozen with it, so a later send is the same. */
export type AtSignBody = {
  receipt_type: 'NORMAL' | 'CANCELLATION';
  schema: {
    standard_v1: {
      amounts_per_vat_rate: { vat_rate: 'ZERO'; amount: string }[];
      amounts_per_payment_type?: {
        payment_type: 'CASH' | 'NON_CASH';
        amount: string;
        currency_code: 'EUR';
      }[];
      line_items: { quantity: '1'; text: string; price_per_unit: string }[];
    };
  };
  metadata: Record<string, string>;
};

export const ZERO_RECEIPT_TEXT = 'Nullbeleg';

const MAX_LINE_TEXT = 255;

function lineText(
  entry: ReceiptSnapshot['invoices'][number],
  correction: boolean,
): string {
  const { timeZone } = resolveCountryPack('AT');
  const reference = `${entry.number} vom ${new Intl.DateTimeFormat('de-AT', {
    timeZone,
    dateStyle: 'medium',
  }).format(new Date(entry.date))}`;
  let text = `Zahlung zu Rechnung ${reference}`;
  if (entry.overpayment) {
    text = `Auszahlung Guthaben zu Rechnung ${reference}`;
  } else if (entry.refund) {
    text = `Auszahlung zu Gutschrift ${reference}`;
  }
  return (correction ? `Storno ${text}` : text).slice(0, MAX_LINE_TEXT);
}

/**
 * Every payment is a reference to an invoice and goes into the 0 % field with its full amount
 * (BMF-AV 175/2026, 4.6.6); without an invoice it is the zero receipt.
 */
export function buildAtSignBody(input: {
  movementNumber: number;
  time: Date;
  snapshot: ReceiptSnapshot;
}): AtSignBody {
  const { snapshot } = input;
  const correction = snapshot.correction !== null;
  const cents = snapshot.invoices.reduce(
    (sum, entry) => sum + Math.round(Number(entry.amount) * 100),
    0,
  );
  return {
    receipt_type: correction ? 'CANCELLATION' : 'NORMAL',
    schema: {
      standard_v1: {
        amounts_per_vat_rate: [
          { vat_rate: 'ZERO', amount: (cents / 100).toFixed(2) },
        ],
        ...(snapshot.tenders.length
          ? {
              amounts_per_payment_type: snapshot.tenders.map((tender) => ({
                payment_type:
                  tender.kind === 'CASH'
                    ? ('CASH' as const)
                    : ('NON_CASH' as const),
                amount: tender.amount,
                currency_code: 'EUR' as const,
              })),
            }
          : {}),
        line_items: snapshot.invoices.length
          ? snapshot.invoices.map((entry) => ({
              quantity: '1' as const,
              text: lineText(entry, correction),
              price_per_unit: entry.amount,
            }))
          : [
              {
                quantity: '1' as const,
                text: ZERO_RECEIPT_TEXT,
                price_per_unit: '0.00',
              },
            ],
      },
    },
    // The provider's time of a late receipt is later, so ours travels with it from the start.
    metadata: {
      acp_movement_number: String(input.movementNumber),
      acp_time: input.time.toISOString(),
    },
  };
}

/** What is stored in `request_body`: the receipt as the customer gets it, and the request. */
export function withAtSignBody(
  snapshot: ReceiptSnapshot,
  movementNumber: number,
  time: Date,
): ReceiptSnapshot {
  return {
    ...snapshot,
    sign: buildAtSignBody({ movementNumber, time, snapshot }),
  };
}

/** The provider's answer as far as ACP reads it. */
export type AtSignedReceipt = {
  _id?: string;
  qr_code_data?: string;
  receipt_number?: string | number;
  cash_register_serial_number?: string;
  time_signature?: number;
  signed?: boolean;
};
