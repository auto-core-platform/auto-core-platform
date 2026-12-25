import {
  CostBearer,
  DiscountType,
  Prisma,
  WorkshopLineItemType,
  WorkshopOrderPurpose,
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
        findFirst: jest.fn().mockResolvedValue({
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
      { getTenantId: jest.fn().mockResolvedValue('tenant-1') } as never,
      { getSiteId: jest.fn().mockResolvedValue('site-1') } as never,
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
  const service = new InvoiceWorkshopDraftProposeService(
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );
  const digestOf = (percent?: number): string => {
    const order = {
      tasks: [
        {
          id: 'task-1',
          line_items: [
            {
              id: 'line-1',
              type: WorkshopLineItemType.PART,
              description: 'Brake pad',
              quantity: 1,
              unit_price: 100,
              tax_rate: 20,
              ...(percent === undefined
                ? {}
                : {
                    line_discount_type: DiscountType.PERCENTAGE,
                    line_discount_value: percent,
                  }),
            },
          ],
        },
      ],
    };
    return service['digestBillableLines'](order as never, 'tenant-1', null, {
      countryRate: new Prisma.Decimal(20),
    } as never);
  };

  it('changes the digest when only the line discount changes', () => {
    expect(digestOf(50)).not.toBe(digestOf(10));
    expect(digestOf(0)).not.toBe(digestOf(10));
    expect(digestOf(0)).toBe(digestOf());
  });
});
