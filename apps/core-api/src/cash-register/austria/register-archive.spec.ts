import { describe, expect, it } from 'vitest';
import {
  buildReceiptContents,
  parseDataLog,
  type CashBookMovement,
} from './register-archive.js';

const payload = (number: number, zero: string) =>
  `_R1-AT1_KASSE_1_${number}_2026-03-02T10:00:00_0,00_0,00_0,00_${zero}_0,00_counter_serial_chain`;

const log = (...payloads: string[]) =>
  JSON.stringify({
    'Belege-Gruppe': [
      {
        'Belege-kompakt': payloads.map(
          (text) => `h.${Buffer.from(text).toString('base64url')}.s`,
        ),
      },
    ],
  });

const receipt = (number: number, zero: string) => ({
  _id: `r${number}`,
  receipt_number: String(number),
  receipt_type: 'NORMAL',
  time_signature: 1_770_000_000,
  qr_code_data: `${payload(number, zero)}_signature`,
  schema: { standard_v1: { line_items: [{ text: `Line ${number}` }] } },
});

const movement: CashBookMovement = {
  number: 7,
  signing_state: 'SIGNED',
  started_at: new Date('2026-03-02T09:00:00Z'),
  original_time: null,
  original_receipt_number: null,
  reason: null,
  response_body: { _id: 'r2' },
  corrects_movement: null,
  lines: [
    {
      business_case: 'FORDERUNGSAUFLOESUNG',
      amount: '120.00',
      invoice: { invoice_number: 'RE-1' },
      credit_note: null,
      old_document_number: null,
    },
  ],
  tenders: [{ kind: 'CARD', amount: '120.00' }],
};

describe('receipt contents of the data log (AUT-4500)', () => {
  it('reads the five amounts of a log entry, also negative ones', () => {
    expect(parseDataLog(log(payload(3, '-120,00')))[0].amounts).toEqual({
      standard: '0.00',
      reduced1: '0.00',
      reduced2: '0.00',
      zero: '-120.00',
      special: '0.00',
      total: '-120.00',
    });
    expect(parseDataLog(log())).toEqual([]);
  });

  it('A20: has the same receipts and amounts as the log, with line texts, invoice and payment', () => {
    const contents = buildReceiptContents({
      dataLog: log(payload(1, '0,00'), payload(2, '120,00')),
      // A receipt outside the exported log stays out.
      providerReceipts: [
        receipt(1, '0,00'),
        receipt(2, '120,00'),
        receipt(3, '5,00'),
      ],
      movements: [movement],
      inPeriod: () => true,
    });

    expect(
      contents.receipts.map((r) => [r.providerReceiptNumber, r.amounts.total]),
    ).toEqual([
      ['1', '0.00'],
      ['2', '120.00'],
    ]);
    expect(contents.receipts[1]).toMatchObject({
      lines: [{ text: 'Line 2' }],
      movement: {
        number: 7,
        lines: [{ invoiceNumber: 'RE-1', amount: '120.00' }],
        payments: [{ kind: 'CARD', amount: '120.00' }],
      },
    });
    expect(contents.cashBook).toHaveLength(1);
    expect(contents.unmatchedReceipts).toEqual([]);
  });

  it('lists a log entry that no receipt of the provider explains', () => {
    const contents = buildReceiptContents({
      dataLog: log(payload(9, '1,00')),
      providerReceipts: [],
      movements: [],
      inPeriod: () => true,
    });
    expect(contents.unmatchedReceipts).toEqual([payload(9, '1,00')]);
  });
});
