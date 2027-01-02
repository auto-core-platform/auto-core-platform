import { describe, expect, it, vi } from 'vitest';
import { Prisma, WorkshopEstimateStatus } from '@prisma/client';
import {
  loadApprovalLimitCheck,
  loadOrderApprovalLimitCheck,
  type ApprovalLimitVersion,
} from './workshop-approval-limit.js';
/** One labor line of 100.00 net, 120.00 gross at 20 %. */
const line = {
  id: 'line-1',
  type: 'LABOR',
  item_no: 'AW',
  description: 'Arbeit',
  quantity: new Prisma.Decimal(1),
  unit_price: new Prisma.Decimal(100),
  gross_unit_price: null,
  tax_rate: new Prisma.Decimal(20),
  part_execution_status: null,
  package_version_id: null,
  cost_bearer: null,
  customer_share_pct: null,
};

function buildTx(
  limit: number | null,
  versions: ApprovalLimitVersion[] | null = null,
  payer: { limit: number; netPrice: number } | null = null,
) {
  const orderFind = vi.fn().mockResolvedValue({
    approval_limit_cents: limit,
    payer_approval_date: payer ? new Date() : null,
    payer_approval_limit_cents: payer?.limit ?? null,
    site_id: 'site-1',
    tasks: [
      {
        id: 'task-1',
        cost_bearer: 'CUSTOMER',
        line_items: [
          payer
            ? { ...line, unit_price: new Prisma.Decimal(payer.netPrice) }
            : line,
        ],
      },
    ],
  });
  const estimateFind = vi
    .fn()
    .mockResolvedValue(versions === null ? null : { versions });
  const tx = {
    workshopOrder: { findFirst: orderFind },
    workshopEstimate: { findFirst: estimateFind },
    // Pricing: an Austrian site without shop supplies or default revenue groups.
    site: {
      findFirst: vi
        .fn()
        .mockResolvedValue({ legal_entity: { country_iso: 'AT' } }),
    },
    financeSettings: { findFirst: vi.fn().mockResolvedValue(null) },
    revenueGroup: { findMany: vi.fn().mockResolvedValue([]) },
  } as unknown as Prisma.TransactionClient;
  return { tx, orderFind, estimateFind };
}

const params = {
  tenantId: 'tenant-1',
  siteId: 'site-1',
  orderId: 'order-1',
};
const version = (
  status: WorkshopEstimateStatus,
  sentAt: Date | null = null,
): ApprovalLimitVersion => ({ status, sent_at: sentAt });

describe('loadApprovalLimitCheck (AUT-3894)', () => {
  it('counts the limit as approval while the gross total is within it, to the cent', async () => {
    const { tx, orderFind } = buildTx(12000);
    await expect(
      loadApprovalLimitCheck(tx, { ...params, versions: [] }),
    ).resolves.toEqual({
      limit_cents: 12000,
      current_gross: '120.00',
      exceeded: false,
      covers_approval: true,
      source: 'INTAKE',
      missing_gross: '0.00',
    });
    expect(orderFind).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'order-1', tenant_id: 'tenant-1', site_id: 'site-1' },
      }),
    );
  });

  it('marks the limit exceeded by the gross total, not the net total', async () => {
    const { tx } = buildTx(11999);
    await expect(
      loadApprovalLimitCheck(tx, { ...params, versions: [] }),
    ).resolves.toMatchObject({ exceeded: true, covers_approval: false });
  });

  it.each([
    version(WorkshopEstimateStatus.SENT),
    version(WorkshopEstimateStatus.DECLINED),
    version(WorkshopEstimateStatus.EXPIRED),
    version(WorkshopEstimateStatus.SUPERSEDED, new Date()),
  ])('does not count as approval once a KVA was sent ($status)', async (v) => {
    const { tx } = buildTx(50000);
    await expect(
      loadApprovalLimitCheck(tx, {
        ...params,
        versions: [version(WorkshopEstimateStatus.DRAFT), v],
      }),
    ).resolves.toMatchObject({ exceeded: false, covers_approval: false });
  });

  it('gives way to an approved KVA', async () => {
    const { tx } = buildTx(50000);
    await expect(
      loadApprovalLimitCheck(tx, {
        ...params,
        versions: [version(WorkshopEstimateStatus.APPROVED)],
      }),
    ).resolves.toBeNull();
  });

  it('answers nothing for an order without a limit', async () => {
    const { tx } = buildTx(null);
    await expect(
      loadApprovalLimitCheck(tx, { ...params, versions: [] }),
    ).resolves.toBeNull();
  });
});

describe('loadOrderApprovalLimitCheck (AUT-3894)', () => {
  it('reads nothing for an order without a limit', async () => {
    const { tx, orderFind, estimateFind } = buildTx(null);
    await expect(
      loadOrderApprovalLimitCheck(tx, 'tenant-1', { id: 'order-1' }),
    ).resolves.toBeNull();
    expect(estimateFind).not.toHaveBeenCalled();
    expect(orderFind).not.toHaveBeenCalled();
  });

  it('reads the estimate of the order in its tenant', async () => {
    const { tx, estimateFind } = buildTx(100, [
      version(WorkshopEstimateStatus.DRAFT),
    ]);
    await expect(
      loadOrderApprovalLimitCheck(tx, 'tenant-1', {
        id: 'order-1',
        site_id: 'site-1',
        approval_limit_cents: 100,
      }),
    ).resolves.toMatchObject({ exceeded: true });
    expect(estimateFind).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { tenant_id: 'tenant-1', workshop_order_id: 'order-1' },
      }),
    );
  });
});

describe('payer approval limit (AUT-4588)', () => {
  // 620.00 gross at 20 %.
  const netPrice = 516.67;

  it('shows the 120.00 above an approval by phone of 500.00', async () => {
    const { tx } = buildTx(null, null, { limit: 50000, netPrice });

    await expect(
      loadApprovalLimitCheck(tx, { ...params, versions: [] }),
    ).resolves.toEqual({
      limit_cents: 50000,
      current_gross: '620.00',
      exceeded: true,
      covers_approval: false,
      source: 'PAYER',
      missing_gross: '120.00',
    });
  });

  it('goes before the intake limit and before an approved KVA', async () => {
    const { tx } = buildTx(100000, null, { limit: 70000, netPrice });

    await expect(
      loadApprovalLimitCheck(tx, {
        ...params,
        versions: [version(WorkshopEstimateStatus.APPROVED)],
      }),
    ).resolves.toMatchObject({
      limit_cents: 70000,
      source: 'PAYER',
      exceeded: false,
      covers_approval: true,
    });
  });

  it('is read for an order that has no intake limit', async () => {
    const { tx } = buildTx(null, null, { limit: 50000, netPrice });

    await expect(
      loadOrderApprovalLimitCheck(tx, 'tenant-1', {
        id: 'order-1',
        site_id: 'site-1',
        payer_approval_date: new Date(),
        payer_approval_limit_cents: 50000,
      }),
    ).resolves.toMatchObject({ missing_gross: '120.00' });
  });
});
