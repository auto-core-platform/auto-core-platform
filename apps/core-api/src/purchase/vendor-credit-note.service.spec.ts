import { describe, expect, it, vi } from 'vitest';
import { Prisma } from '@prisma/client';
import { VendorCreditNoteService } from './vendor-credit-note.service.js';

const D = (value: string) => new Prisma.Decimal(value);

function setup(
  prisma: Record<string, unknown>,
  authorizedLegalEntityIds: string[] = ['le-1', 'le-2'],
) {
  const withSites = {
    site: {
      findMany: vi.fn().mockResolvedValue(
        authorizedLegalEntityIds.map((legal_entity_id) => ({
          legal_entity_id,
        })),
      ),
    },
    ...prisma,
  };
  return new VendorCreditNoteService(
    withSites as never,
    {
      getTenantId: () => Promise.resolve('t1'),
      getAuthenticatedUser: () => undefined,
    } as never,
    {
      listAuthorizedSiteIds: vi
        .fn()
        .mockResolvedValue(
          authorizedLegalEntityIds.map((_, i) => `s-${i + 1}`),
        ),
    } as never,
    {} as never,
  );
}

describe('VendorCreditNoteService (AUT-2779)', () => {
  it('caps the page size and totals all open credit, not only the page', async () => {
    const findMany = vi.fn().mockResolvedValue([]);
    const aggregate = vi
      .fn()
      .mockResolvedValue({ _sum: { remaining_amount: D('900.5') } });
    const service = setup({
      vendorCreditNote: {
        findMany,
        aggregate,
        count: vi.fn().mockResolvedValue(250),
      },
    });

    const result = await service.list({
      openOnly: true,
      page: 2,
      pageSize: 1000,
    });

    const open = {
      tenant_id: 't1',
      remaining_amount: { gt: 0 },
      AND: [
        {
          OR: [
            { legal_entity_id: { in: ['le-1', 'le-2'] } },
            { legal_entity_id: null },
          ],
        },
      ],
    };
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: open, skip: 100, take: 100 }),
    );
    expect(aggregate).toHaveBeenCalledWith(
      expect.objectContaining({ where: open }),
    );
    expect(result.meta).toEqual({
      page: 2,
      pageSize: 100,
      totalCount: 250,
      pageCount: 3,
      hasMore: true,
    });
    expect(result.open_total).toBe('900.50');
  });

  it.each([
    ['another company', 'le-2', [], 'VENDOR_CREDIT_NOTE_LEGAL_ENTITY_MISMATCH'],
    ['the same company', 'le-1', [], undefined],
    [
      'the same company that was reversed',
      'le-1',
      [{ id: 'counter' }],
      'PURCHASE_PAYMENT_INVOICE_NOT_PAYABLE',
    ],
  ])(
    'offset against a bill of %s',
    async (_label, billEntity, reversals, code) => {
      const note = {
        id: 'c1',
        vendor_id: 'v1',
        legal_entity_id: 'le-1',
        total_amount: D('60'),
        remaining_amount: D('60'),
        tax_rate: D('20'),
        vendor: { name: 'Teile' },
        purchase_invoice: null,
        return_credits: [],
      };
      const tx = {
        vendorCreditNote: {
          updateMany: vi.fn(),
          findFirst: vi.fn().mockResolvedValue(note),
          findFirstOrThrow: vi.fn().mockResolvedValue(note),
        },
        purchaseInvoice: {
          updateMany: vi.fn(),
          findFirst: vi.fn().mockResolvedValue({
            id: 'b1',
            vendor_id: 'v1',
            legal_entity_id: billEntity,
            status: 'POSTED',
            total_amount: D('100'),
            payments: [],
            reversals,
          }),
        },
        purchaseInvoicePayment: { create: vi.fn() },
        // No complained pieces on the bill (AUT-4594).
        purchaseInvoiceLine: { findMany: vi.fn().mockResolvedValue([]) },
      };
      const service = setup({
        $transaction: (run: (client: typeof tx) => unknown) => run(tx),
        user: { findFirst: vi.fn().mockResolvedValue(null) },
      });
      const call = service.offset('c1', {
        purchaseInvoiceId: 'b1',
        amount: 10,
      });

      if (code) {
        await expect(call).rejects.toMatchObject({ response: { code } });
        expect(tx.purchaseInvoicePayment.create).not.toHaveBeenCalled();
      } else {
        await call;
        expect(tx.purchaseInvoicePayment.create).toHaveBeenCalledTimes(1);
      }
    },
  );

  /** A recorded credit, held by `run` or by no export run. */
  function setCostType(run: { id: string } | null) {
    const row = {
      id: 'c1',
      total_amount: D('60'),
      remaining_amount: D('60'),
      tax_rate: D('20'),
      tax_code: 'DOMESTIC',
      cost_type: 'FREIGHT',
      cost_type_chosen: true,
      return_credits: [],
      vendor: { name: 'Teile' },
      purchase_invoice: null,
    };
    const updateMany = vi.fn();
    const findRun = vi.fn().mockResolvedValue(run);
    const service = setup({
      vendorCreditNote: {
        findFirst: vi.fn().mockResolvedValue(row),
        findFirstOrThrow: vi.fn().mockResolvedValue(row),
        updateMany,
      },
      accountingExport: { findFirst: findRun },
    });
    return { call: service.setCostType('c1', 'FREIGHT'), updateMany, findRun };
  }

  it('changes the cost type while only withdrawn runs hold the credit (AUT-4885)', async () => {
    const { call, updateMany, findRun } = setCostType(null);

    await expect(call).resolves.toMatchObject({ cost_type: 'FREIGHT' });
    expect(updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { cost_type: 'FREIGHT', cost_type_chosen: true },
      }),
    );
    expect(findRun).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ withdrawn_at: null }),
      }),
    );
  });

  it('keeps the cost type of an exported credit (AUT-4885)', async () => {
    const { call, updateMany } = setCostType({ id: 'run-1' });

    await expect(call).rejects.toMatchObject({
      response: { code: 'VENDOR_CREDIT_NOTE_EXPORTED' },
    });
    expect(updateMany).not.toHaveBeenCalled();
  });
});
