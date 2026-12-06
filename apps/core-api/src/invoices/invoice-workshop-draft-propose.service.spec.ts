import { CostBearer, WorkshopOrderPurpose } from '@prisma/client';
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
