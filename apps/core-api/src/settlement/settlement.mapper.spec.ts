import type { FiscalReceipt, Invoice, Payment } from '@prisma/client';
import { mapSettlementResponse } from './settlement.mapper.js';

const invoice = { id: 'inv-1', status: 'ISSUED' } as Invoice;

function payment(
  extra: object,
): Payment & { fiscal_receipts: FiscalReceipt[] } {
  return {
    id: 'pay-1',
    idempotency_key: 'idem',
    status: 'SETTLED',
    method: 'CARD',
    amount: { toFixed: () => '120.00' },
    currency: 'EUR',
    external_receipt_number: 'K-4711',
    external_receipt_date: new Date('2026-12-09T00:00:00.000Z'),
    fiscal_receipts: [],
    ...extra,
  } as unknown as Payment & { fiscal_receipts: FiscalReceipt[] };
}

describe('mapSettlementResponse recordedByName (AUT-2381)', () => {
  it('uses the full name of the recording user', () => {
    const dto = mapSettlementResponse(
      invoice,
      payment({
        recorded_by_user: {
          firstName: 'Anna',
          lastName: 'Berger',
          email: 'a@x.at',
        },
      }),
    );
    expect(dto.payment?.recordedByName).toBe('Anna Berger');
  });

  it('falls back to the email, null without user, and omits the field when not loaded', () => {
    const byEmail = mapSettlementResponse(
      invoice,
      payment({
        recorded_by_user: { firstName: null, lastName: null, email: 'a@x.at' },
      }),
    );
    expect(byEmail.payment?.recordedByName).toBe('a@x.at');
    const none = mapSettlementResponse(
      invoice,
      payment({ recorded_by_user: null }),
    );
    expect(none.payment?.recordedByName).toBeNull();
    const notLoaded = mapSettlementResponse(invoice, payment({}));
    expect(notLoaded.payment).not.toHaveProperty('recordedByName');
  });
});
