import type { AtSignBody } from '../austria/at-sign-body.js';

/**
 * AUT-4489: what a register receipt says, frozen in `cash_movements.request_body` when the money is
 * taken. A reprint renders the same data again; the TSE answer is kept in `response_body`.
 */
export type ReceiptSnapshot = {
  company: {
    name: string;
    addressStreet: string;
    addressZip: string;
    addressCity: string;
    taxNumber: string | null;
    vatId: string | null;
  };
  registerSerial: string;
  env: 'TEST' | 'LIVE';
  cashierName: string | null;
  invoices: {
    number: string;
    date: string;
    amount: string;
    /** AUT-4490: paid out on a credit note; `number` and `date` name it. */
    refund?: boolean;
    /** AUT-4490: the old-system invoice a payout belongs to. */
    oldInvoice?: string;
    /** AUT-4490: paid out without a credit note; `number` and `date` name the invoice. */
    overpayment?: boolean;
  }[];
  tenders: { kind: 'CASH' | 'CARD'; amount: string }[];
  cashGiven: string | null;
  change: string | null;
  /** Late entry after an ACP outage: the paper receipt written by hand. */
  paper: { time: string; number: string } | null;
  /** Set on a correction: the number of the entry it cancels, and why. */
  correction: { number: number; reason: string } | null;
  /** AUT-4499, Austria: a receipt with 0.00 and no payment. */
  zeroReceipt?: boolean;
  /** AUT-4499, Austria: the request to sign, sent again unchanged after an outage. */
  sign?: AtSignBody;
};

/** The TSE answer as stored: dates as ISO strings. */
export type StoredTseTransaction = {
  id: string;
  state: string;
  number: number;
  startedAt: string;
  endedAt: string | null;
  clientSerialNumber: string;
  tssSerialNumber: string;
  signature: { value: string; counter: string };
  qrCodeData: string | null;
};
