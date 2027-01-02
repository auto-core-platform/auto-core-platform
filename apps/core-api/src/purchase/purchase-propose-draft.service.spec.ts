import { describe, expect, it, vi } from 'vitest';
import { Prisma } from '@prisma/client';
import { AgentPolicyTier } from '@prisma/client';
import { evaluateAgentPolicy } from '../agent-policy/agent-policy.evaluator.js';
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
    user: { findUnique: vi.fn().mockResolvedValue({ id: 'user-1' }) },
    tenantMember: { findFirst: vi.fn().mockResolvedValue({ id: 'm-1' }) },
    vendor: {
      findFirst: vi.fn().mockResolvedValue({
        id: VENDOR,
        name: 'Teile Nord',
        is_active: true,
        supportedBrands: [],
      }),
    },
    partsRequisition: {
      findFirst: vi.fn().mockResolvedValue({ id: REQUISITION }),
    },
    partsReservation: {
      findMany: vi.fn().mockResolvedValue([reservation]),
    },
    catalogItem: { findMany: vi.fn().mockResolvedValue([part]) },
    vendorArticle: { findMany: vi.fn().mockResolvedValue([]) },
    site: { findFirst: vi.fn().mockResolvedValue({ id: 'site-1' }) },
  };
  const tenantContext = {
    getAuthenticatedUser: () => ({ userId: 'uid-1', role: 'ADMIN' }),
    getTenantId: vi.fn().mockResolvedValue('tenant-1'),
  };
  const requisitions = {
    createPurchaseOrderForRequisition: vi
      .fn()
      .mockResolvedValue({ id: 'po-1' }),
  };
  const service = new PurchaseProposeDraftService(
    prisma as never,
    tenantContext as never,
    { getSiteId: vi.fn().mockResolvedValue('site-1') } as never,
    requisitions as never,
  );
  return { service, requisitions, prisma };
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
    await expect(service.buildPolicyContext(input)).resolves.toEqual({
      amount_eur: 17,
    });
  });
});

/** One reservation slice and part per line, priced by the catalog cost. */
function buildLines(lines: Array<{ quantity: string; cost: string | null }>) {
  const built = buildService();
  const uid = (kind: number, index: number) =>
    `00000000-0000-4000-8000-0000000${kind}${String(index).padStart(4, '0')}`;
  const parts = lines.map((line, index) => ({
    id: uid(2, index),
    sku: `SKU-${index}`,
    name: `Part ${index}`,
    unit: 'pcs',
    cost_price: line.cost === null ? null : new Prisma.Decimal(line.cost),
    brand_id: null,
    brand: null,
  }));
  built.prisma.catalogItem.findMany.mockResolvedValue(parts);
  built.prisma.partsReservation.findMany.mockResolvedValue(
    lines.map((line, index) => ({
      id: uid(1, index),
      quantity: new Prisma.Decimal(line.quantity),
      status: 'OPEN',
      purchase_order_item_id: null,
      requisition_line: { requisition_id: REQUISITION },
      workshop_task_line_item: {
        catalog_item_id: uid(2, index),
        catalog_item: parts[index],
        workshop_task: { workshop_order: { site_id: 'site-1' } },
      },
    })),
  );
  const proposal = {
    vendor_id: VENDOR,
    requisition_id: REQUISITION,
    lines: lines.map((line, index) => ({
      reservation_id: uid(1, index),
      catalog_item_id: uid(2, index),
      cost_basis: { version: 1, unit_cost_net: line.cost ?? '5.00' },
    })),
  };
  return { ...built, proposal };
}

function evaluateWithLimit(
  context: Parameters<typeof evaluateAgentPolicy>[1],
): AgentPolicyTier {
  const now = new Date();
  return evaluateAgentPolicy('purchase_order.propose_draft', context, {
    id: 'rule-1',
    version: 1,
    action_type: 'purchase_order.propose_draft',
    tier: AgentPolicyTier.AUTO,
    conditions: { amount_max: 100 },
    enabled: true,
    source: 'tenant',
    created_at: now,
    updated_at: now,
  }).tier;
}

describe('purchase order approval limit (AUT-4803)', () => {
  it('needs approval for 100 x 5.00 with a limit of 100.00', async () => {
    const { service, proposal } = buildLines([
      { quantity: '100', cost: '5.00' },
    ]);

    const context = await service.buildPolicyContext(proposal);

    expect(context).toEqual({ amount_eur: 500 });
    expect(evaluateWithLimit(context)).toBe(AgentPolicyTier.PROPOSE);
  });

  it.each([
    ['below', '9', 99, AgentPolicyTier.AUTO],
    ['at', '10', 100, AgentPolicyTier.AUTO],
    ['above', '11', 101, AgentPolicyTier.PROPOSE],
  ])(
    'compares several lines %s the limit',
    async (_case, quantity, total, tier) => {
      const { service, proposal } = buildLines([
        { quantity: '10', cost: '5.00' },
        { quantity: '40', cost: '1.00' },
        { quantity, cost: '1.00' },
      ]);

      const context = await service.buildPolicyContext(proposal);

      expect(context).toEqual({ amount_eur: total });
      expect(evaluateWithLimit(context)).toBe(tier);
    },
  );

  it('uses one total for the limit check, preview and created draft', async () => {
    const { service, proposal, requisitions } = buildLines([
      { quantity: '3', cost: '0.335' },
      { quantity: '3', cost: '0.335' },
    ]);

    const context = await service.buildPolicyContext(proposal);
    const draft = await service.applyDraft(proposal);

    // Rounded per line (1.01 + 1.01), not on the summed quantity (2.01).
    expect(draft.totals.net).toBe('2.02');
    expect(context).toEqual({ amount_eur: 2.02 });
    expect(requisitions.createPurchaseOrderForRequisition).toHaveBeenCalledWith(
      REQUISITION,
      expect.objectContaining({
        items: proposal.lines.map((line) => ({
          reservationId: line.reservation_id,
          unitCost: 0.335,
        })),
      }),
    );
  });

  it.each([
    ['reservation', [{ quantity: '1', cost: '5.00' }], true],
    ['price', [{ quantity: '1', cost: null }], false],
  ])(
    'needs approval when a %s is missing',
    async (_case, lines, dropReservations) => {
      const { service, proposal, prisma } = buildLines(lines);
      if (dropReservations) {
        prisma.partsReservation.findMany.mockResolvedValue([]);
      }

      const context = await service.buildPolicyContext(proposal);

      expect(context).toEqual({ amount_unknown: true });
      expect(evaluateWithLimit(context)).toBe(AgentPolicyTier.PROPOSE);
    },
  );

  it('rejects an invalid payload', async () => {
    const { service } = buildService();

    await expect(service.buildPolicyContext({})).rejects.toThrow(
      'Invalid purchase order proposal payload',
    );
  });

  it('does not hide an unexpected failure', async () => {
    const { service, proposal, prisma } = buildLines([
      { quantity: '1', cost: '5.00' },
    ]);
    prisma.partsReservation.findMany.mockRejectedValue(new Error('db down'));

    await expect(service.buildPolicyContext(proposal)).rejects.toThrow(
      'db down',
    );
  });
});
