import { Prisma } from '@prisma/client';
import { VendorCreditNoteService } from './vendor-credit-note.service.js';

const D = (value: string) => new Prisma.Decimal(value);

/** A supplier credit note saved by an entity (`le-2`) whose lock date is 30.11.2025 (AUT-2878). */
function saveDated(creditDate: string, postingDate?: string) {
  process.env.INVOICE_PDF_BUCKET = 'test-bucket';
  const lockDate = jest
    .fn()
    .mockResolvedValue({ lock_date: new Date('2025-11-30T00:00:00.000Z') });
  const create = jest.fn().mockResolvedValue({
    total_amount: D('60'),
    remaining_amount: D('60'),
    tax_rate: D('20'),
    vendor: { name: 'Teile' },
    purchase_invoice: null,
    return_credits: [],
  });
  const tx = {
    $queryRaw: jest.fn(),
    $executeRaw: jest.fn(),
    legalEntityFinanceSettings: { findFirst: lockDate },
    vendorCreditNote: { findFirst: jest.fn(), create },
  };
  const service = new VendorCreditNoteService(
    {
      $transaction: (run: (client: typeof tx) => unknown) => run(tx),
      vendor: { findFirst: jest.fn().mockResolvedValue({ id: 'v1' }) },
      site: {
        findFirst: jest.fn().mockResolvedValue({
          legal_entity: { id: 'le-2', country_iso: 'AT' },
        }),
      },
      user: { findFirst: jest.fn().mockResolvedValue(null) },
    } as never,
    {
      getTenantId: () => Promise.resolve('t1'),
      getAuthenticatedUser: () => undefined,
    } as never,
    { getSiteId: () => Promise.resolve('s1') } as never,
    { publishImmutableObject: jest.fn() } as never,
  );
  const call = service.create(
    {
      vendorId: 'v1',
      creditNumber: 'GS-1',
      creditDate,
      postingDate,
      amount: 60,
      taxRate: 20,
    },
    { buffer: Buffer.from('%PDF-1.4'), originalname: 'gutschrift.pdf' },
  );
  return { call, create, lockDate };
}

describe('VendorCreditNoteService lock date (AUT-2779)', () => {
  it.each(['2025-11-30', '2025-11-15'])(
    'refuses the posting day %s in the locked period and writes nothing',
    async (day) => {
      const { call, create } = saveDated(day, day);

      await expect(call).rejects.toMatchObject({
        response: { code: 'FISCAL_PERIOD_LOCKED' },
      });
      expect(create).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['a locked month, no day chosen', '2025-11-15', undefined, '2025-12-01'],
    ['a chosen open day', '2025-11-15', '2025-12-09', '2025-12-09'],
    ['an open month', '2025-12-03', undefined, '2025-12-03'],
  ])(
    'books a credit of %s with its own posting date (AUT-4613)',
    async (_case, creditDate, chosen, booked) => {
      const { call, create } = saveDated(creditDate, chosen);

      await call;

      expect(create.mock.calls[0][0].data).toMatchObject({
        credit_date: new Date(`${creditDate}T00:00:00.000Z`),
        posting_date: new Date(`${booked}T00:00:00.000Z`),
      });
    },
  );

  it('refuses a posting day before the credit date (AUT-4613)', async () => {
    const { call, create } = saveDated('2025-12-05', '2025-12-04');

    await expect(call).rejects.toMatchObject({
      response: { code: 'PURCHASE_POSTING_DATE_BEFORE_DOCUMENT_DATE' },
    });
    expect(create).not.toHaveBeenCalled();
  });

  it('saves a credit note dated after the lock date of its own company', async () => {
    const { call, create, lockDate } = saveDated('2025-12-01');

    await call;

    expect(create).toHaveBeenCalledTimes(1);
    expect(lockDate).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { tenant_id: 't1', legal_entity_id: 'le-2' },
      }),
    );
  });
});
