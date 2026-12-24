import { Prisma } from '@prisma/client';
import { VendorCreditNoteService } from './vendor-credit-note.service.js';

const D = (value: string) => new Prisma.Decimal(value);

/** A supplier credit note saved by an entity (`le-2`) whose lock date is 30.11.2025 (AUT-2878). */
function saveDated(creditDate: string) {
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
      amount: 60,
      taxRate: 20,
    },
    { buffer: Buffer.from('%PDF-1.4'), originalname: 'gutschrift.pdf' },
  );
  return { call, create, lockDate };
}

describe('VendorCreditNoteService lock date (AUT-2779)', () => {
  it.each(['2025-11-30', '2025-11-15'])(
    'refuses a credit note dated %s in the locked period and writes nothing',
    async (creditDate) => {
      const { call, create } = saveDated(creditDate);

      await expect(call).rejects.toMatchObject({
        response: { code: 'FISCAL_PERIOD_LOCKED' },
      });
      expect(create).not.toHaveBeenCalled();
    },
  );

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
