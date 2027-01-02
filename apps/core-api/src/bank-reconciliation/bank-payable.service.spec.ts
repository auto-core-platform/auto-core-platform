import { Prisma, type BankTransaction } from '@prisma/client';
import { BankPayableService } from './bank-payable.service.js';

describe('BankPayableService.debitsWithSuggestion', () => {
  const failingDb = {
    purchaseInvoice: {
      findMany: () => {
        throw new Error('no query expected');
      },
    },
  } as unknown as Prisma.TransactionClient;

  it('queries nothing when an import holds no debits', async () => {
    const service = new BankPayableService();
    await expect(
      service.debitsWithSuggestion(failingDb, 'tenant', [null, null]),
    ).resolves.toEqual(new Set());
    await expect(
      service.debitsWithSuggestion(failingDb, 'tenant', []),
    ).resolves.toEqual(new Set());
  });
});

describe('BankPayableService.suggest (AUT-2917)', () => {
  const previous = process.env.BANK_RECONCILIATION_IBAN_HMAC_SECRET;
  beforeAll(() => {
    process.env.BANK_RECONCILIATION_IBAN_HMAC_SECRET = 'a'.repeat(32);
  });
  afterAll(() => {
    process.env.BANK_RECONCILIATION_IBAN_HMAC_SECRET = previous;
  });

  const bill = (id: string, dueDay: number) => ({
    id,
    invoice_number: `ER-${id}`,
    vendor_invoice_number: id,
    invoice_date: new Date(Date.UTC(2020, 0, 1)),
    due_date: new Date(Date.UTC(2020, 0, dueDay)),
    total_amount: new Prisma.Decimal(100),
    skonto_percent: null,
    skonto_deadline: null,
    vendor: { name: 'Teile GmbH', iban: null },
    payments: [],
    holds: [] as object[],
  });
  const debit = {
    is_credit: false,
    is_return_debit: false,
    tenant_id: 'tenant',
    amount: new Prisma.Decimal(100),
    booking_date: new Date(Date.UTC(2020, 0, 10)),
    reference_text: null,
    remitter_name: 'Teile GmbH',
    remitter_iban_fingerprint: null,
    currency: 'EUR',
  } as unknown as BankTransaction;

  it('orders equally good bills by due date, oldest first, and names vendor and dates', async () => {
    const db = {
      purchaseInvoice: {
        findMany: () => Promise.resolve([bill('a', 9), bill('b', 1)]),
      },
    } as unknown as Prisma.TransactionClient;

    const suggestions = await new BankPayableService().suggest(db, debit);

    expect(suggestions.map(({ invoiceId }) => invoiceId)).toEqual(['b', 'a']);
    expect(suggestions[0]).toMatchObject({
      customerName: 'Teile GmbH',
      invoiceDate: '2020-01-01',
      dueDate: '2020-01-01',
    });
  });

  it('never proposes a held bill, also one held in part (AUT-4911)', async () => {
    const hold = { reason: 'OTHER', note: 'x', amount: null, hold_until: null };
    const bills = [
      { ...bill('whole', 1), holds: [hold] },
      {
        ...bill('part', 2),
        holds: [{ ...hold, amount: new Prisma.Decimal(20) }],
      },
      {
        ...bill('over', 3),
        holds: [{ ...hold, hold_until: new Date(Date.UTC(2020, 0, 1)) }],
      },
    ];
    const db = {
      purchaseInvoice: { findMany: () => Promise.resolve(bills) },
    } as unknown as Prisma.TransactionClient;

    const suggestions = await new BankPayableService().suggest(db, debit);

    expect(suggestions.map(({ invoiceId }) => invoiceId)).toEqual(['over']);
  });
});
