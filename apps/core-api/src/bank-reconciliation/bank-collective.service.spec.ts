import { Prisma, type BankTransaction } from '@prisma/client';
import type { AuditService } from '../audit/audit.service.js';
import { BankCollectiveService } from './bank-collective.service.js';

const DAY = new Date(new Date().toISOString().slice(0, 10));

const bill = (index: number, vendorId: string, vendorName: string) => ({
  id: `bill-${String(index).padStart(5, '0')}`,
  vendor_id: vendorId,
  vendor: { name: vendorName, iban: null },
  invoice_number: `R-${index}`,
  vendor_invoice_number: `V-${index}`,
  due_date: DAY,
  total_amount: new Prisma.Decimal(100),
  skonto_percent: null,
  skonto_deadline: null,
  status: 'POSTED',
  payments: [],
  holds: [] as object[],
});

type Query = {
  where: { vendor_id?: string };
  take: number;
  cursor?: { id: string };
  skip?: number;
};

/** Answers like the database for the supplier filter and the cursor pages, rows in id order. */
function database(rows: ReturnType<typeof bill>[]) {
  const findMany = ({ where, take, cursor, skip = 0 }: Query) => {
    const found = rows.filter(
      (row) => !where.vendor_id || row.vendor_id === where.vendor_id,
    );
    const from = cursor ? found.findIndex((row) => row.id === cursor.id) : 0;
    return Promise.resolve(found.slice(from + skip, from + skip + take));
  };
  return {
    purchaseInvoice: { findMany },
    vendorCreditNote: { findMany: () => Promise.resolve([]) },
  } as unknown as Prisma.TransactionClient;
}

describe('BankCollectiveService.options with many open bills (AUT-4617)', () => {
  const rows = [
    ...Array.from({ length: 1200 }, (_, i) => bill(i, 'v-other', 'Andere AG')),
    bill(1200, 'v-late', 'Sammel GmbH'),
  ];
  const transfer = {
    tenant_id: 't-1',
    legal_entity_id: 'le-1',
    booking_date: DAY,
    amount: new Prisma.Decimal(100),
    reference_text: 'Einzug',
    remitter_name: 'Sammel GmbH',
    remitter_iban_fingerprint: null,
  } as unknown as BankTransaction;
  const service = new BankCollectiveService({} as AuditService);
  const previous = process.env.BANK_RECONCILIATION_IBAN_HMAC_SECRET;
  beforeAll(() => {
    process.env.BANK_RECONCILIATION_IBAN_HMAC_SECRET = 'a'.repeat(32);
  });
  afterAll(() => {
    process.env.BANK_RECONCILIATION_IBAN_HMAC_SECRET = previous;
  });

  it.each([
    ['the chosen', 'v-late'],
    ['the guessed', undefined],
  ])('offers the bill of %s supplier behind 1200 others', async (_, chosen) => {
    const found = await service.options(database(rows), transfer, chosen);

    expect(found.vendorId).toBe('v-late');
    expect(found.vendors.map((vendor) => vendor.vendorId)).toEqual([
      'v-other',
      'v-late',
    ]);
    expect(found.bills.map((row) => row.invoiceId)).toEqual(['bill-01200']);
  });

  it('shows the mark of a held bill and leaves it unticked (AUT-4911)', async () => {
    const hold = {
      reason: 'WRONG_PRICE',
      note: null,
      amount: null,
      hold_until: null,
    };
    const held = { ...bill(1, 'v-late', 'Sammel GmbH'), holds: [hold] };
    const free = bill(2, 'v-late', 'Sammel GmbH');

    const found = await service.options(
      database([held, free]),
      transfer,
      'v-late',
    );

    expect(
      found.bills.map((row) => [row.preselected, row.hold?.reason ?? null]),
    ).toEqual([
      [false, 'WRONG_PRICE'],
      [true, null],
    ]);
  });
});
