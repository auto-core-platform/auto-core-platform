import { Prisma } from '@prisma/client';
import { purchaseOrderProposePolicyContext } from '../pending-action-executor/pending-action-executor.handlers.js';
import { PurchaseProposeDraftService } from './purchase-propose-draft.service.js';

const id = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
const VENDOR = id(1);
const REQUISITION = id(2);
const RESERVATION = id(3);
const PART = id(4);

const input = {
  vendor_id: VENDOR,
  requisition_id: REQUISITION,
  lines: [
    {
      reservation_id: RESERVATION,
      catalog_item_id: PART,
      cost_basis: { version: 1, unit_cost_net: '0.034' },
    },
  ],
};

function buildService() {
  const part = {
    id: PART,
    sku: 'CLIP-1',
    name: 'Clip',
    unit: 'pcs',
    cost_price: new Prisma.Decimal('0.0340'),
    brand_id: null,
    brand: null,
  };
  const reservation = {
    id: RESERVATION,
    quantity: new Prisma.Decimal('500'),
    status: 'OPEN',
    purchase_order_item_id: null,
    requisition_line: { requisition_id: REQUISITION },
    workshop_task_line_item: {
      catalog_item_id: PART,
      catalog_item: part,
      workshop_task: { workshop_order: { site_id: 'site-1' } },
    },
  };
  const prisma = {
    user: { findUnique: jest.fn().mockResolvedValue({ id: 'user-1' }) },
    tenantMember: { findFirst: jest.fn().mockResolvedValue({ id: 'm-1' }) },
    vendor: {
      findFirst: jest.fn().mockResolvedValue({
        id: VENDOR,
        name: 'Teile Nord',
        is_active: true,
        supportedBrands: [],
      }),
    },
    partsRequisition: {
      findFirst: jest.fn().mockResolvedValue({ id: REQUISITION }),
    },
    partsReservation: {
      findMany: jest.fn().mockResolvedValue([reservation]),
    },
    catalogItem: { findMany: jest.fn().mockResolvedValue([part]) },
    vendorArticle: { findMany: jest.fn().mockResolvedValue([]) },
    site: { findFirst: jest.fn().mockResolvedValue({ id: 'site-1' }) },
  };
  const tenantContext = {
    getAuthenticatedUser: () => ({ userId: 'uid-1', role: 'ADMIN' }),
    getTenantId: jest.fn().mockResolvedValue('tenant-1'),
  };
  const requisitions = {
    createPurchaseOrderForRequisition: jest
      .fn()
      .mockResolvedValue({ id: 'po-1' }),
  };
  const service = new PurchaseProposeDraftService(
    prisma as never,
    tenantContext as never,
    { getSiteId: jest.fn().mockResolvedValue('site-1') } as never,
    requisitions as never,
  );
  return { service, requisitions };
}

describe('PurchaseProposeDraftService (AUT-3264)', () => {
  it('proposes a part with a stored cost of 0.034 per piece', async () => {
    const { service, requisitions } = buildService();

    const result = await service.applyDraft(input);

    expect(result.lines[0]).toMatchObject({
      unit_cost_net: '0.034',
      line_net: '17.00',
    });
    expect(result.totals.net).toBe('17.00');
    expect(requisitions.createPurchaseOrderForRequisition).toHaveBeenCalledWith(
      REQUISITION,
      expect.objectContaining({
        items: [{ reservationId: RESERVATION, unitCost: 0.034 }],
      }),
    );
    expect(purchaseOrderProposePolicyContext(input)).toEqual({
      amount_eur: 0.034,
    });
  });
});
