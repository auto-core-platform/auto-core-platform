import { describe, expect, it, vi } from 'vitest';
import { Prisma } from '@prisma/client';
import { VendorCreditNoteService } from './vendor-credit-note.service.js';
import {
  asMember,
  inClosingUntil,
  refusedInClosing,
} from '../finance/closing-permission.spec.support.js';

const D = (value: string) => new Prisma.Decimal(value);

/** A supplier credit note saved by an entity (`le-2`) whose lock date is 30.11.2025 (AUT-2878). */
function saveDated(
  creditDate: string,
  postingDate?: string,
  settings: object = { lock_date: new Date('2025-11-30T00:00:00.000Z') },
) {
  process.env.INVOICE_PDF_BUCKET = 'test-bucket';
  const lockDate = vi.fn().mockResolvedValue(settings);
  const create = vi.fn().mockResolvedValue({
    total_amount: D('60'),
    remaining_amount: D('60'),
    tax_rate: D('20'),
    vendor: { name: 'Teile' },
    purchase_invoice: null,
    return_credits: [],
  });
  const tx = {
    $queryRaw: vi.fn(),
    $executeRaw: vi.fn(),
    legalEntityFinanceSettings: { findFirst: lockDate },
    vendorCreditNote: { findFirst: vi.fn(), create },
  };
  const service = new VendorCreditNoteService(
    {
      $transaction: (run: (client: typeof tx) => unknown) => run(tx),
      vendor: { findFirst: vi.fn().mockResolvedValue({ id: 'v1' }) },
      site: {
        findFirst: vi.fn().mockResolvedValue({
          legal_entity: { id: 'le-2', country_iso: 'AT' },
        }),
      },
      user: { findFirst: vi.fn().mockResolvedValue(null) },
    } as never,
    {
      getTenantId: () => Promise.resolve('t1'),
      getAuthenticatedUser: () => undefined,
    } as never,
    { getSiteId: () => Promise.resolve('s1') } as never,
    { publishImmutableObject: vi.fn() } as never,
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

  it('goes by the closing date only for a user without the permission (AUT-4900)', async () => {
    const save = (role: string, postingDate?: string) =>
      asMember(role, () =>
        saveDated('2025-12-15', postingDate, inClosingUntil('2025-12-31')),
      );
    const refused = save('SALES', '2025-12-31');
    await expect(refused.call).rejects.toMatchObject(
      refusedInClosing('2025-12-31'),
    );
    expect(refused.create).not.toHaveBeenCalled();

    for (const [role, day] of [
      ['SALES', '2026-01-01'],
      ['ACCOUNTING', '2025-12-15'],
    ]) {
      const { call, create } = save(role);
      await call;
      expect(create.mock.calls[0][0].data.posting_date).toEqual(
        new Date(`${day}T00:00:00.000Z`),
      );
    }
  });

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
