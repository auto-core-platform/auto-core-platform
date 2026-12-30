import { closingPayload, type PayloadMovement } from './closing-payload.js';

const movement = (
  number: number,
  over: Partial<PayloadMovement> = {},
): PayloadMovement => ({
  id: `movement-${number}`,
  number,
  signing_state: 'SIGNED',
  user_id: 'user-1',
  started_at: new Date('2027-03-01T09:00:00Z'),
  ended_at: new Date('2027-03-01T09:01:00Z'),
  original_time: null,
  original_receipt_number: null,
  reason: null,
  error_text: null,
  tse_data: { start: {} },
  corrects_movement: null,
  lines: [
    {
      business_case: 'FORDERUNGSAUFLOESUNG',
      vat_key: 5,
      vat_rate: null,
      amount: '119.00',
      invoice: {
        invoice_number: 'RE-1',
        date_day: new Date('2027-02-28'),
      },
      credit_note: null,
      old_document_number: null,
      old_document_date: null,
    },
  ],
  tenders: [{ kind: 'CASH', amount: '119.00' }],
  ...over,
});

const build = (movements: PayloadMovement[]) =>
  closingPayload({
    number: 3,
    businessDay: '2027-03-01',
    createdAt: new Date('2027-03-01T18:00:00Z'),
    clientId: 'client-1',
    userNames: new Map([['user-1', 'Kasse Kim']]),
    movements,
  });

describe('closingPayload', () => {
  it('WHEN a movement is unsigned THEN it is in the export with its error text', () => {
    const [signed, unsigned] = build([
      movement(1),
      movement(2, {
        signing_state: 'UNSIGNED_TSE_FAILURE',
        error_text: `TSE step finishTransaction failed: unavailable ${'x'.repeat(300)}`,
      }),
    ]).transactions;

    expect(signed.security).toEqual({ tss_tx_id: 'movement-1' });
    expect(unsigned.head.type).toBe('Beleg');
    expect(unsigned.security.error_message).toMatch(/^TSE step finish/);
    expect(unsigned.security.error_message).toHaveLength(200);
    expect(unsigned.data.full_amount_incl_vat).toBe(119);
  });

  it('WHEN a dialog was abandoned THEN it is an AVBelegabbruch with 0.00 and no part of the totals', () => {
    const payload = build([
      movement(1),
      movement(2, { signing_state: 'CANCELLED' }),
    ]);

    expect(payload.transactions[1]).toMatchObject({
      head: { type: 'AVBelegabbruch', number: 2 },
      data: { full_amount_incl_vat: 0, lines: [] },
    });
    expect(payload.cash_statement.payment).toMatchObject({
      full_amount: 119,
      cash_amount: 119,
    });
    expect(payload.head.last_transaction_export_id).toBe('movement-2');
  });

  it('WHEN a movement has no document THEN the list of references is left out, because the provider refuses an empty one', () => {
    const [first, second] = build([
      movement(1),
      movement(2, {
        lines: [
          {
            ...movement(2).lines[0],
            business_case: 'GELDTRANSIT',
            invoice: null,
          },
        ],
      }),
    ]).transactions;

    expect(first.head.references).toHaveLength(1);
    expect(JSON.parse(JSON.stringify(second.head))).not.toHaveProperty(
      'references',
    );
  });

  it('WHEN an expense carries 19 % THEN gross, net and VAT add up', () => {
    const [expense] = build([
      movement(1, {
        lines: [
          {
            business_case: 'AUSZAHLUNG',
            vat_key: 1,
            vat_rate: '19.00',
            amount: '-11.90',
            invoice: null,
            credit_note: null,
            old_document_number: null,
            old_document_date: null,
          },
        ],
        tenders: [{ kind: 'CASH', amount: '-11.90' }],
      }),
    ]).transactions;

    expect(expense.data.amounts_per_vat_id).toEqual([
      {
        incl_vat: -11.9,
        excl_vat: -10,
        vat: -1.9,
        vat_definition_export_id: 1,
      },
    ]);
    expect(expense.data.lines[0].business_case.type).toBe('Auszahlung');
  });

  it('WHEN two expenses carry 19 % THEN the closing totals are the sum of the transactions', () => {
    const expense = (number: number) =>
      movement(number, {
        lines: [
          {
            business_case: 'AUSZAHLUNG',
            vat_key: 1,
            vat_rate: '19.00',
            amount: '-10.00',
            invoice: null,
            credit_note: null,
            old_document_number: null,
            old_document_date: null,
          },
        ],
        tenders: [{ kind: 'CASH', amount: '-10.00' }],
      });
    const payload = build([expense(1), expense(2)]);
    const perTransaction = {
      incl_vat: -10,
      excl_vat: -8.4,
      vat: -1.6,
      vat_definition_export_id: 1,
    };

    for (const row of payload.transactions) {
      expect(row.data.amounts_per_vat_id).toEqual([perTransaction]);
    }
    expect(payload.cash_statement.business_cases[0].amounts_per_vat_id).toEqual(
      [
        {
          incl_vat: -20,
          excl_vat: -16.8,
          vat: -3.2,
          vat_definition_export_id: 1,
        },
      ],
    );
  });

  it('WHEN a payment is corrected THEN it is a Storno that refers to the original', () => {
    const [correction] = build([
      movement(5, {
        corrects_movement: { id: 'movement-1', closing: { number: 2 } },
      }),
    ]).transactions;

    expect(correction.head.storno).toBe(true);
    expect(correction.head.references).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: 'ExterneRechnung',
          external_export_id: 'RE-1',
        }),
        {
          type: 'Transaktion',
          cash_register_export_id: 'client-1',
          cash_point_closing_export_id: 2,
          transaction_export_id: 'movement-1',
        },
      ]),
    );
  });

  it('WHEN a paper receipt was entered later THEN its number and time are in the export', () => {
    const [late] = build([
      movement(1, {
        original_receipt_number: 'B-17',
        original_time: new Date('2027-02-27T10:00:00Z'),
        reason: 'ACP war nicht erreichbar',
      }),
    ]).transactions;

    expect(late.data.notes).toBe(
      'Nacherfassung: Papierbeleg B-17, 2027-02-27T10:00:00.000Z; ACP war nicht erreichbar',
    );
  });
});
