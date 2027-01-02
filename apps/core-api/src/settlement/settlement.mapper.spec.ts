import { describe, expect, it } from 'vitest';
import {
  InvoiceTaxMode,
  Prisma,
  type FiscalReceipt,
  type Invoice,
  type Payment,
} from '@prisma/client';
import { createMarginSchemeSnapshotV2 } from '../invoices/margin-scheme-snapshot.spec.support.js';
import {
  mapPaymentHistoryItem,
  mapSettlementResponse,
} from './settlement.mapper.js';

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

describe('mapPaymentHistoryItem write-off (AUT-2915)', () => {
  const row = {
    ...payment({ method: 'BANK_TRANSFER', amount: new Prisma.Decimal(100) }),
    createdAt: new Date('2026-11-10T10:00:00.000Z'),
    bank_transaction: null,
    write_off: {
      id: 'wo-1',
      reason: 'SKONTO' as const,
      amount: new Prisma.Decimal('51.30'),
      net: new Prisma.Decimal('42.75'),
      tax: new Prisma.Decimal('8.55'),
      booked_on: new Date('2026-11-10T00:00:00.000Z'),
      reversed_on: null,
      createdAt: new Date('2026-11-10T10:00:00.000Z'),
      created_by_user: null,
      legal_entity: { name: 'Autohaus', vat_id: 'ATU12345678' },
    },
  };

  it.each(['AT', 'DE'] as const)(
    'marks a %s margin-scheme write-off and names the legal note',
    (country) => {
      const snapshot = createMarginSchemeSnapshotV2(country);
      const { writeOff } = mapPaymentHistoryItem(row, {
        tax_mode: InvoiceTaxMode.MARGIN_SCHEME,
        snapshot,
      });
      expect(writeOff?.marginScheme).toBe(true);
      expect(writeOff?.marginSchemeLegalNote).toContain(
        country === 'AT' ? '§ 24 UStG' : '§ 25a UStG',
      );
    },
  );

  it('leaves a standard write-off unmarked', () => {
    const { writeOff } = mapPaymentHistoryItem(row, {
      tax_mode: InvoiceTaxMode.STANDARD,
      snapshot: null,
    });
    expect(writeOff).toMatchObject({
      marginScheme: false,
      marginSchemeLegalNote: null,
    });
  });

  it('AUT-4237: does not list money on a written-off receivable as a write-off', () => {
    const item = mapPaymentHistoryItem(
      { ...row, write_off: { ...row.write_off, reason: 'RECOVERY' as const } },
      { tax_mode: InvoiceTaxMode.STANDARD, snapshot: null },
    );
    expect(item).not.toHaveProperty('writeOff');
  });
});
