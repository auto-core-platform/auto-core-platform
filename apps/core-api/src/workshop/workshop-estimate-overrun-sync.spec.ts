import { afterEach, describe, expect, it, vi } from 'vitest';
import { atEstimatePricing } from '../invoices/line-tax-rate.spec.support.js';
import { Logger } from '@nestjs/common';
import {
  AuditActorType,
  AuditLogAction,
  Prisma,
  ShopSuppliesBase,
  WorkshopLineItemType,
} from '@prisma/client';
import type { SiteContextService } from '../common/services/site-context.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { WorkshopEstimateOverrunWarning } from './workshop-estimate-overrun.helpers.js';
import {
  evaluateOverrun,
  recordFirstDetection,
  syncWorkshopEstimateOverrunAfterWrite,
} from './workshop-estimate-overrun-sync.js';

const WARNING: WorkshopEstimateOverrunWarning = {
  total_over_threshold: true,
  new_work_lines: false,
  approved_total_gross: '192.00',
  current_total_gross: '230.00',
  threshold_pct: '15.00',
  new_line_count: 0,
};

/** The approved estimate: one version with no lines, so any line the order gets afterwards is new. */
const APPROVED_BASELINE = {
  id: 'version-1',
  snapshot: { totals: { total_gross: '192.00' }, lines: [] },
};

const LABOR_LINE = {
  id: 'line-1',
  type: WorkshopLineItemType.LABOR,
  item_no: 'AW-01',
  description: 'Ölwechsel',
  quantity: new Prisma.Decimal('1'),
  unit_price: new Prisma.Decimal('100.00'),
  tax_rate: null,
  part_execution_status: null,
};

/** The active site of the request the write was made in. */
function activeSite(siteId = 'site-1'): Pick<SiteContextService, 'getSiteId'> {
  return { getSiteId: vi.fn().mockResolvedValue(siteId) };
}

/** A PrismaService stand-in for the calls the overrun sync makes. The transaction runs its callback on `tx`. */
function prismaStub() {
  const tx = {
    workshopEstimateOverrun: {
      createMany: vi.fn().mockResolvedValue({ count: 1 }),
      findFirst: vi.fn().mockResolvedValue({ id: 'overrun-1' }),
    },
    auditLog: { create: vi.fn().mockResolvedValue({}) },
  };
  const client = {
    standardFee: { findFirst: vi.fn().mockResolvedValue(null) },
    workshopEstimateOverrun: {
      findFirst: vi.fn().mockResolvedValue(null),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    workshopEstimateVersion: { findFirst: vi.fn().mockResolvedValue(null) },
    workshopOrder: { findFirst: vi.fn().mockResolvedValue(null) },
    site: { findFirst: vi.fn().mockResolvedValue(null) },
    financeSettings: { findFirst: vi.fn().mockResolvedValue(null) },
    revenueGroup: { findMany: vi.fn().mockResolvedValue([]) },
    $transaction: vi.fn(
      async (callback: (client: typeof tx) => Promise<unknown>) => callback(tx),
    ),
  };
  return { prisma: client as unknown as PrismaService, client, tx };
}

describe('syncWorkshopEstimateOverrunAfterWrite', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('writes nothing for an order that has no approved estimate yet', async () => {
    const { prisma, client } = prismaStub();

    await syncWorkshopEstimateOverrunAfterWrite(
      prisma,
      activeSite(),
      'tenant-1',
      'order-1',
    );

    expect(client.workshopEstimateVersion.findFirst).toHaveBeenCalledTimes(1);
    expect(client.$transaction).not.toHaveBeenCalled();
  });

  it('reads the order in the active site, the scope the write ran in', async () => {
    const { prisma, client } = prismaStub();
    client.workshopEstimateVersion.findFirst.mockResolvedValue(
      APPROVED_BASELINE,
    );
    client.workshopOrder.findFirst.mockResolvedValue({
      id: 'order-1',
      tasks: [],
    });

    await syncWorkshopEstimateOverrunAfterWrite(
      prisma,
      activeSite('site-7'),
      'tenant-1',
      'order-1',
    );

    expect(client.workshopOrder.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'order-1', tenant_id: 'tenant-1', site_id: 'site-7' },
      }),
    );
  });

  it('writes nothing while the order still matches the approved estimate', async () => {
    const { prisma, client } = prismaStub();
    client.workshopEstimateVersion.findFirst.mockResolvedValue(
      APPROVED_BASELINE,
    );
    client.workshopOrder.findFirst.mockResolvedValue({
      id: 'order-1',
      tasks: [],
    });

    await syncWorkshopEstimateOverrunAfterWrite(
      prisma,
      activeSite(),
      'tenant-1',
      'order-1',
    );

    expect(client.$transaction).not.toHaveBeenCalled();
  });

  it('records the overrun with its system audit row when a write adds a line the approved estimate does not have', async () => {
    const { prisma, client, tx } = prismaStub();
    client.workshopEstimateVersion.findFirst.mockResolvedValue(
      APPROVED_BASELINE,
    );
    client.workshopOrder.findFirst.mockResolvedValue({
      id: 'order-1',
      tasks: [{ id: 'task-1', line_items: [LABOR_LINE] }],
    });

    await syncWorkshopEstimateOverrunAfterWrite(
      prisma,
      activeSite(),
      'tenant-1',
      'order-1',
    );

    expect(tx.workshopEstimateOverrun.createMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: [
          expect.objectContaining({
            tenant_id: 'tenant-1',
            workshop_estimate_version_id: 'version-1',
            new_work_lines: true,
          }),
        ],
        skipDuplicates: true,
      }),
    );
    expect(tx.auditLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        entity_type: 'WorkshopEstimateOverrun',
        entity_id: 'overrun-1',
        action: AuditLogAction.CREATE,
        actor_type: AuditActorType.SYSTEM,
      }),
    });
  });

  describe('stored overrun state', () => {
    const stored = (over: boolean, lines: boolean, gross: string) => ({
      id: 'overrun-1',
      total_over_threshold: over,
      new_work_lines: lines,
      detected_total_gross: new Prisma.Decimal(gross),
      notified_at: null,
      notified_amount_gross: null,
      customer_reaction: null,
      is_open: true,
    });
    const withLine = (quantity = '1') => ({
      id: 'order-1',
      tasks: [
        {
          id: 't1',
          line_items: [
            { ...LABOR_LINE, quantity: new Prisma.Decimal(quantity) },
          ],
        },
      ],
    });

    it('moves a record that was first written under the threshold to over once the total goes over', async () => {
      const { prisma, client } = prismaStub();
      client.workshopEstimateVersion.findFirst.mockResolvedValue(
        APPROVED_BASELINE,
      );
      client.workshopOrder.findFirst.mockResolvedValue(withLine('3'));
      client.workshopEstimateOverrun.findFirst.mockResolvedValue(
        stored(false, true, '120.00'),
      );

      await syncWorkshopEstimateOverrunAfterWrite(
        prisma,
        activeSite(),
        'tenant-1',
        'order-1',
      );

      expect(client.workshopEstimateOverrun.updateMany).toHaveBeenCalledWith({
        where: { id: 'overrun-1', tenant_id: 'tenant-1' },
        data: expect.objectContaining({
          total_over_threshold: true,
          new_work_lines: true,
        }),
      });
    });

    it('clears the flags when the lines are gone and the total is back to the approved one', async () => {
      const { prisma, client } = prismaStub();
      client.workshopEstimateVersion.findFirst.mockResolvedValue({
        ...APPROVED_BASELINE,
        snapshot: { totals: { total_gross: '0.00' }, lines: [] },
      });
      client.workshopOrder.findFirst.mockResolvedValue({
        id: 'order-1',
        tasks: [],
      });
      client.workshopEstimateOverrun.findFirst.mockResolvedValue(
        stored(true, true, '120.00'),
      );

      await syncWorkshopEstimateOverrunAfterWrite(
        prisma,
        activeSite(),
        'tenant-1',
        'order-1',
      );

      expect(client.workshopEstimateOverrun.updateMany).toHaveBeenCalledWith({
        where: { id: 'overrun-1', tenant_id: 'tenant-1' },
        data: {
          total_over_threshold: false,
          new_work_lines: false,
          detected_total_gross: new Prisma.Decimal(0),
        },
      });
    });

    it('writes nothing when the stored state already matches the order', async () => {
      const { prisma, client } = prismaStub();
      client.workshopEstimateVersion.findFirst.mockResolvedValue(
        APPROVED_BASELINE,
      );
      client.workshopOrder.findFirst.mockResolvedValue(withLine());
      client.workshopEstimateOverrun.findFirst.mockResolvedValue(
        stored(false, true, '120.00'),
      );

      await syncWorkshopEstimateOverrunAfterWrite(
        prisma,
        activeSite(),
        'tenant-1',
        'order-1',
      );

      expect(client.workshopEstimateOverrun.updateMany).not.toHaveBeenCalled();
    });
  });

  it('closes the open marker when the total is back in range (overrun resolved)', async () => {
    const { prisma, client } = prismaStub();
    client.workshopEstimateVersion.findFirst.mockResolvedValue(
      APPROVED_BASELINE,
    );
    client.workshopOrder.findFirst.mockResolvedValue({
      id: 'order-1',
      tasks: [],
    });
    client.workshopEstimateOverrun.findFirst.mockResolvedValue({
      id: 'overrun-1',
      total_over_threshold: false,
      new_work_lines: false,
      detected_total_gross: new Prisma.Decimal('0'),
      notified_at: null,
      notified_amount_gross: null,
      customer_reaction: null,
      is_open: true,
    });

    await syncWorkshopEstimateOverrunAfterWrite(
      prisma,
      activeSite(),
      'tenant-1',
      'order-1',
    );

    expect(client.workshopEstimateOverrun.updateMany).toHaveBeenCalledWith({
      where: {
        tenant_id: 'tenant-1',
        workshop_estimate_version_id: 'version-1',
        is_open: true,
        customer_reaction: null,
      },
      data: { is_open: false },
    });
  });

  it('re-opens the marker when the total moved after the customer agreed', async () => {
    const { prisma, client } = prismaStub();
    client.workshopEstimateVersion.findFirst.mockResolvedValue(
      APPROVED_BASELINE,
    );
    client.workshopOrder.findFirst.mockResolvedValue({
      id: 'order-1',
      tasks: [{ id: 'task-1', line_items: [LABOR_LINE] }],
    });
    client.workshopEstimateOverrun.findFirst.mockResolvedValue({
      id: 'overrun-1',
      total_over_threshold: false,
      new_work_lines: true,
      detected_total_gross: new Prisma.Decimal('120.00'),
      notified_at: new Date('2026-06-01T08:00:00.000Z'),
      notified_amount_gross: new Prisma.Decimal('200.00'),
      customer_reaction: 'AGREED',
      is_open: false,
    });

    await syncWorkshopEstimateOverrunAfterWrite(
      prisma,
      activeSite(),
      'tenant-1',
      'order-1',
    );

    expect(client.workshopEstimateOverrun.updateMany).toHaveBeenCalledWith({
      where: {
        tenant_id: 'tenant-1',
        workshop_estimate_version_id: 'version-1',
        is_open: false,
        customer_reaction: 'AGREED',
      },
      data: { is_open: true },
    });
  });

  it('keeps the marker closed while the agreed total is still the current total', async () => {
    const { prisma, client } = prismaStub();
    client.workshopEstimateVersion.findFirst.mockResolvedValue(
      APPROVED_BASELINE,
    );
    client.workshopOrder.findFirst.mockResolvedValue({
      id: 'order-1',
      tasks: [{ id: 'task-1', line_items: [LABOR_LINE] }],
    });
    client.workshopEstimateOverrun.findFirst.mockResolvedValue({
      id: 'overrun-1',
      total_over_threshold: false,
      new_work_lines: true,
      detected_total_gross: new Prisma.Decimal('120.00'),
      notified_at: new Date('2026-06-01T08:00:00.000Z'),
      notified_amount_gross: new Prisma.Decimal('120.00'),
      customer_reaction: 'AGREED',
      is_open: false,
    });

    await syncWorkshopEstimateOverrunAfterWrite(
      prisma,
      activeSite(),
      'tenant-1',
      'order-1',
    );

    expect(client.workshopEstimateOverrun.updateMany).not.toHaveBeenCalled();
  });

  it('skips the check, without failing the write, when the request has no active site', async () => {
    const warn = vi
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
    const { prisma, client } = prismaStub();
    client.workshopEstimateVersion.findFirst.mockResolvedValue(
      APPROVED_BASELINE,
    );
    const noActiveSite = {
      getSiteId: vi.fn().mockRejectedValue(new Error('no active site')),
    };

    await expect(
      syncWorkshopEstimateOverrunAfterWrite(
        prisma,
        noActiveSite,
        'tenant-1',
        'order-1',
      ),
    ).resolves.toBeUndefined();
    expect(client.$transaction).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('no active site'),
    );
  });

  it('logs a failed check and does not fail the write that caused it', async () => {
    const warn = vi
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
    const { prisma, client } = prismaStub();
    client.workshopEstimateVersion.findFirst.mockRejectedValue(
      new Error('connection reset'),
    );

    await expect(
      syncWorkshopEstimateOverrunAfterWrite(
        prisma,
        activeSite(),
        'tenant-1',
        'order-1',
      ),
    ).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('connection reset'),
    );
  });
});

describe('recordFirstDetection', () => {
  it('writes the overrun record and its system audit row in one transaction', async () => {
    const { prisma, client, tx } = prismaStub();

    await recordFirstDetection(prisma, 'tenant-1', 'version-1', WARNING);

    expect(client.$transaction).toHaveBeenCalledTimes(1);
    expect(tx.workshopEstimateOverrun.createMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: [
          expect.objectContaining({
            tenant_id: 'tenant-1',
            workshop_estimate_version_id: 'version-1',
            approved_total_gross: new Prisma.Decimal('192.00'),
            detected_total_gross: new Prisma.Decimal('230.00'),
            total_over_threshold: true,
            new_work_lines: false,
          }),
        ],
        skipDuplicates: true,
      }),
    );
    expect(tx.auditLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        tenant_id: 'tenant-1',
        entity_type: 'WorkshopEstimateOverrun',
        entity_id: 'overrun-1',
        action: AuditLogAction.CREATE,
        actor_type: AuditActorType.SYSTEM,
      }),
    });
  });

  it('writes no audit row when the baseline was already recorded', async () => {
    const { prisma, tx } = prismaStub();
    tx.workshopEstimateOverrun.createMany.mockResolvedValue({ count: 0 });

    await recordFirstDetection(prisma, 'tenant-1', 'version-1', WARNING);

    expect(tx.workshopEstimateOverrun.findFirst).not.toHaveBeenCalled();
    expect(tx.auditLog.create).not.toHaveBeenCalled();
  });

  it('fails when the record it has just written cannot be read back', async () => {
    const { prisma, tx } = prismaStub();
    tx.workshopEstimateOverrun.findFirst.mockResolvedValue(null);

    await expect(
      recordFirstDetection(prisma, 'tenant-1', 'version-1', WARNING),
    ).rejects.toThrow('not readable');
    expect(tx.auditLog.create).not.toHaveBeenCalled();
  });
});

describe('evaluateOverrun against a baseline from before shop supplies (AUT-2528)', () => {
  const SUPPLIES = {
    percent: new Prisma.Decimal('5'),
    base: ShopSuppliesBase.BOTH,
    cap_net: null,
    revenue_group: null,
  };
  const order = {
    tasks: [
      {
        id: 't',
        line_items: [
          { ...LABOR_LINE, gross_unit_price: null, package_version_id: null },
        ],
      },
    ],
  } as never;
  const baseline = (
    lines: Array<{ source_line_id: string }>,
    total: string,
    documentAmounts = true,
  ) => ({
    snapshot: {
      totals: {
        total_gross: total,
        ...(documentAmounts ? { document_amounts: true } : {}),
      },
      lines,
    },
  });

  it('adds no warning and no extra total when the approved version has no shop supplies line', () => {
    const { warning, currentGross } = evaluateOverrun(
      baseline([{ source_line_id: 'line-1' }], '120.00'),
      order,
      '15',
      atEstimatePricing(SUPPLIES),
    );
    expect(warning).toBeNull();
    expect(currentGross.toFixed(2)).toBe('120.00');
  });

  it('keeps the unchanged approved total at deviation 0: current equals approved', () => {
    const { currentGross } = evaluateOverrun(
      baseline([{ source_line_id: 'line-1' }], '120.00'),
      order,
      '15',
      atEstimatePricing(),
    );
    expect(currentGross.toFixed(2)).toBe('120.00');
  });

  it('includes shop supplies when the approved version has them', () => {
    const { warning, currentGross } = evaluateOverrun(
      baseline(
        [{ source_line_id: 'line-1' }, { source_line_id: 'shop-supplies' }],
        '126.00',
      ),
      order,
      '15',
      atEstimatePricing(SUPPLIES),
    );
    expect(warning).toBeNull();
    expect(currentGross.toFixed(2)).toBe('126.00');
  });

  it('counts the rounding row in the current total like the approved total does', () => {
    const grossOrder = {
      tasks: [
        {
          id: 't',
          line_items: [
            {
              ...LABOR_LINE,
              id: 'a',
              quantity: new Prisma.Decimal('2'),
              unit_price: new Prisma.Decimal('89.99'),
              gross_unit_price: null,
              package_version_id: null,
            },
            {
              ...LABOR_LINE,
              id: 'b',
              type: WorkshopLineItemType.PART,
              quantity: new Prisma.Decimal('3'),
              unit_price: new Prisma.Decimal('12.35'),
              gross_unit_price: null,
              package_version_id: null,
            },
            {
              ...LABOR_LINE,
              id: 'c',
              type: WorkshopLineItemType.FEE,
              unit_price: new Prisma.Decimal('8.33'),
              gross_unit_price: new Prisma.Decimal('9.99'),
              package_version_id: null,
            },
          ],
        },
      ],
    } as never;
    const { warning, currentGross } = evaluateOverrun(
      baseline(
        [
          { source_line_id: 'a' },
          { source_line_id: 'b' },
          { source_line_id: 'c' },
        ],
        '270.42',
      ),
      grossOrder,
      '15',
      atEstimatePricing(),
    );
    expect(warning).toBeNull();
    expect(currentGross.toFixed(2)).toBe('270.42');
  });

  it('compares a version from before the shared calculation with the old line sum, so a settled overrun stays settled', () => {
    const grossOrder = {
      tasks: [
        {
          id: 't',
          line_items: [
            {
              ...LABOR_LINE,
              id: 'fee',
              type: WorkshopLineItemType.FEE,
              unit_price: new Prisma.Decimal('8.33'),
              gross_unit_price: new Prisma.Decimal('9.99'),
              package_version_id: null,
            },
          ],
        },
      ],
    } as never;
    // Old sum: 8,33 + 1,67 = 10,00 (the amount stored as "notified" back then), not the new 9,99 / 9,98 total.
    const { warning, currentGross } = evaluateOverrun(
      baseline([{ source_line_id: 'fee' }], '10.00', false),
      grossOrder,
      '15',
      atEstimatePricing(SUPPLIES),
    );
    expect(warning).toBeNull();
    expect(currentGross.toFixed(2)).toBe('10.00');
  });
});

describe('evaluateOverrun with line rates (AUT-4368)', () => {
  it.each([7, 0])('prices an unchanged %s % line at its own rate', (rate) => {
    const gross = (100 + rate).toFixed(2);
    const line = { ...LABOR_LINE, tax_rate: new Prisma.Decimal(rate) };
    const { warning, currentGross } = evaluateOverrun(
      {
        snapshot: {
          totals: { total_gross: gross, document_amounts: true },
          lines: [{ source_line_id: line.id, gross }],
        },
      },
      {
        tasks: [{ id: 'task-1', cost_bearer: null, line_items: [line] }],
      } as never,
      '0.00',
      atEstimatePricing(null),
    );

    expect(currentGross.toFixed(2)).toBe(gross);
    expect(warning).toBeNull();
  });
});
