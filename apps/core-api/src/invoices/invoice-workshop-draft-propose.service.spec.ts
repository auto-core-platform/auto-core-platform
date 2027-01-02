import { describe, expect, it, vi } from 'vitest';
import {
  CostBearer,
  DiscountType,
  Prisma,
  WorkshopLineItemType,
  WorkshopOrderPurpose,
  WorkshopOrderStatus,
} from '@prisma/client';
import { InvoiceWorkshopDraftProposeService } from './invoice-workshop-draft-propose.service.js';
import { proposeInvoiceDraftFromOrderInputSchema } from './invoice-workshop-draft-propose.schema.js';

describe('proposeInvoiceDraftFromOrderInputSchema', () => {
  it('accepts workshop_order_id and optional command_id', () => {
    expect(
      proposeInvoiceDraftFromOrderInputSchema.parse({
        workshop_order_id: '00000000-0000-4000-8000-000000000001',
      }),
    ).toEqual({
      workshop_order_id: '00000000-0000-4000-8000-000000000001',
    });
    expect(
      proposeInvoiceDraftFromOrderInputSchema.parse({
        workshop_order_id: '00000000-0000-4000-8000-000000000001',
        command_id: '00000000-0000-4000-8000-000000000099',
      }).command_id,
    ).toBe('00000000-0000-4000-8000-000000000099');
  });

  it('rejects unknown fields', () => {
    expect(() =>
      proposeInvoiceDraftFromOrderInputSchema.parse({
        workshop_order_id: '00000000-0000-4000-8000-000000000001',
        site_id: '00000000-0000-4000-8000-000000000002',
      }),
    ).toThrow();
  });
});

describe('InvoiceWorkshopDraftProposeService split invoicing guard (AUT-640)', () => {
  it('refuses to propose a draft for an order with warranty, goodwill or internal work', async () => {
    const prisma = {
      workshopOrder: {
        findFirst: vi.fn().mockResolvedValue({
          id: 'wo-1',
          purpose: WorkshopOrderPurpose.CUSTOMER_REPAIR,
          tasks: [
            {
              cost_bearer: CostBearer.WARRANTY,
              line_items: [{ cost_bearer: null }],
            },
          ],
        }),
      },
    };
    const service = new InvoiceWorkshopDraftProposeService(
      prisma as never,
      { getTenantId: vi.fn().mockResolvedValue('tenant-1') } as never,
      { getSiteId: vi.fn().mockResolvedValue('site-1') } as never,
      {} as never,
    );
    await expect(
      service.enrichInput({
        workshop_order_id: '00000000-0000-4000-8000-000000000001',
      }),
    ).rejects.toMatchObject({
      response: { code: 'SPLIT_INVOICING_USE_APP' },
    });
  });
});

describe('InvoiceWorkshopDraftProposeService lines digest (AUT-4354)', () => {
  const INPUT = { workshop_order_id: '00000000-0000-4000-8000-000000000001' };

  const serviceFor = (percent?: number, invoices: unknown[] = []) => {
    const line = {
      id: 'line-1',
      type: WorkshopLineItemType.PART,
      description: 'Brake pad',
      quantity: new Prisma.Decimal(1),
      unit_price: new Prisma.Decimal(100),
      ...(percent === undefined
        ? {}
        : {
            line_discount_type: DiscountType.PERCENTAGE,
            line_discount_value: new Prisma.Decimal(percent),
          }),
    };
    const prisma = {
      workshopOrder: {
        findFirst: vi.fn().mockResolvedValue({
          id: 'wo-1',
          site_id: 'site-1',
          status: WorkshopOrderStatus.COMPLETED,
          customer_id: 'customer-1',
          customer: {
            id: 'customer-1',
            first_name: 'Ada',
            last_name: 'Test',
            address_street: 'Testweg 1',
            address_city: 'Wien',
            address_zip: '1010',
            address_country: 'AT',
          },
          tasks: [{ id: 'task-1', line_items: [line] }],
          invoices,
        }),
      },
      site: { findFirst: vi.fn().mockResolvedValue(null) },
      financeSettings: { findFirst: vi.fn().mockResolvedValue(null) },
      revenueGroup: { findMany: vi.fn().mockResolvedValue([]) },
    };
    return new InvoiceWorkshopDraftProposeService(
      prisma as never,
      { getTenantId: vi.fn().mockResolvedValue('tenant-1') } as never,
      { getSiteId: vi.fn().mockResolvedValue('site-1') } as never,
      {} as never,
    );
  };

  const digestOf = async (
    percent?: number,
    invoices?: unknown[],
  ): Promise<unknown> => {
    const enriched = await serviceFor(percent, invoices).enrichInput(INPUT);
    return (enriched as Record<string, unknown>).pinned_billable_digest;
  };

  it('changes the digest when only the line discount changes', async () => {
    const tenPercent = await digestOf(10);
    expect(await digestOf(50)).not.toBe(tenPercent);
    expect(await digestOf(0)).not.toBe(tenPercent);
    expect(await digestOf(0)).toBe(await digestOf());
  });

  it('counts the discount taken over from the credited invoice (AUT-4829)', async () => {
    const credited = (percent: number | null) => [
      {
        id: 'invoice-1',
        invoice_number: 'R-1',
        cost_bearer: CostBearer.CUSTOMER,
        fully_credited_at: new Date('2027-01-01T00:00:00Z'),
        global_discount_type: percent && DiscountType.PERCENTAGE,
        global_discount_value: percent && new Prisma.Decimal(percent),
        items: [{ workshop_task_line_item_id: 'line-1' }],
      },
    ];
    const grossOf = async (invoices: unknown[]) =>
      (await serviceFor(undefined, invoices).buildPolicyContext(INPUT))
        .amount_eur;

    expect(await grossOf(credited(null))).toBe(120);
    expect(await grossOf(credited(10))).toBe(108);

    const plain = await digestOf();
    expect(await digestOf(undefined, credited(null))).toBe(plain);
    const tenPercent = await digestOf(undefined, credited(10));
    expect(tenPercent).not.toBe(plain);
    expect(await digestOf(undefined, credited(5))).not.toBe(tenPercent);
  });
});
