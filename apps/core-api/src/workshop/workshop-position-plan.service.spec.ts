import { beforeEach, describe, expect, it, vi } from 'vitest';
import { pricedCatalogRows } from '../parts-pricing/parts-pricing.spec.support.js';
import { ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { WorkshopPositionPlanService } from './workshop-position-plan.service.js';
import { laborNetCents, partNetCents } from './workshop-position-plan.math.js';

type ReservePartLine = (
  tx: Prisma.TransactionClient,
  tenantId: string,
  siteId: string,
  lineItemId: string,
  catalogItemId: string,
  quantity: Prisma.Decimal,
) => Promise<void>;

describe('WorkshopPositionPlanService', () => {
  const mockPrisma = {
    workshopCommandPreset: { findMany: vi.fn().mockResolvedValue([]) },
    laborOperation: { findMany: vi.fn() },
    catalogItem: { findMany: vi.fn() },
  };
  const mockAtp = {};

  let service: WorkshopPositionPlanService;

  beforeEach(() => {
    vi.clearAllMocks();
    service = new WorkshopPositionPlanService(
      mockPrisma as never,
      mockAtp as never,
    );
  });

  it('computes labor net cents with integer half-up rounding', () => {
    expect(laborNetCents(90, 9000)).toBe(13500);
    expect(partNetCents(1500, 4200)).toBe(6300);
  });

  it('flags stale plans when unit price changes', () => {
    const line = {
      kind: 'LABOR' as const,
      laborOperationId: 'l1',
      catalogItemId: null,
      description: 'Service',
      quantity: '1.500',
      unit: 'h',
      unitPriceCents: 9000,
      netCents: 13500,
      reservation: 'not_applicable' as const,
      durationMinutes: 90,
    };
    const stored = {
      version: 1,
      fingerprint: 'a',
      lines: [line],
    };
    const recomputed = {
      version: 1,
      fingerprint: 'b',
      lines: [{ ...line, unitPriceCents: 9500, netCents: 14250 }],
    };
    expect(() => service.assertStoredPlanMatches(stored, recomputed)).toThrow(
      ConflictException,
    );
  });

  it('requires a reviewed plan when recomputed lines exist but stored plan is missing', () => {
    expect(() =>
      service.assertStoredPlanMatches(null, {
        version: 1,
        fingerprint: 'x',
        lines: [],
      }),
    ).toThrow(ConflictException);
  });

  it('re-resolves part quantity from position_lines on apply stale check', async () => {
    const catalogId = '00000000-0000-4000-8000-000000000099';
    mockPrisma.catalogItem.findMany.mockResolvedValue([
      {
        id: catalogId,
        sku: 'OIL',
        name: 'Engine oil',
        unit: 'pcs',
        retail_price: new Prisma.Decimal('42.00'),
      },
    ]);
    mockPrisma.laborOperation.findMany.mockResolvedValue([]);

    const reviewed = await service.resolvePlan('tenant-1', 'site-1', {
      position_lines: [{ catalog_item_id: catalogId, quantity_milli: 2500 }],
    });
    const applyPayload = {
      position_lines: [{ catalog_item_id: catalogId, quantity_milli: 2500 }],
      position_plan: service.toPayloadPositionPlan(reviewed!),
    };
    const stored = service.parseStoredPlan(applyPayload);
    const recomputed = await service.resolvePlan(
      'tenant-1',
      'site-1',
      applyPayload,
      {
        forApplyStaleCheck: true,
      },
    );
    expect(stored?.lines[0].quantity).toBe('2.500');
    expect(() =>
      service.assertStoredPlanMatches(stored, recomputed),
    ).not.toThrow();
  });

  it('skips creating tasks when the order already has plan-backed tasks', async () => {
    const tx = {
      standardFee: { findFirst: vi.fn().mockResolvedValue(null) },
      workshopTask: {
        count: vi.fn().mockResolvedValue(2),
        create: vi.fn(),
      },
      workshopTaskLineItem: { create: vi.fn() },
    };
    await service.applyPlanInTransaction(
      tx as never,
      'tenant-1',
      'site-1',
      'order-1',
      'SCHEDULED',
      {
        version: 1,
        fingerprint: 'x',
        lines: [],
      },
    );
    expect(tx.workshopTask.create).not.toHaveBeenCalled();
  });

  it('returns preview questions instead of throwing for unknown presets', async () => {
    mockPrisma.laborOperation.findMany.mockResolvedValue([]);
    mockPrisma.catalogItem.findMany.mockResolvedValue([]);
    const plan = await service.resolvePlan('tenant-1', 'site-1', {
      position_lines: [{ preset_key: 'unknown.service' }],
    });
    expect(plan?.lines).toHaveLength(0);
    expect(plan?.questions).toEqual([
      {
        code: 'UNSUPPORTED_SERVICE',
        message: 'Preset unknown.service is not configured at this site',
        preset_key: 'unknown.service',
      },
    ]);
  });

  it('throws PLAN_STALE when catalog price changes between review and apply', async () => {
    const catalogId = '00000000-0000-4000-8000-000000000099';
    mockPrisma.catalogItem.findMany.mockResolvedValue([
      {
        id: catalogId,
        sku: 'OIL',
        name: 'Engine oil',
        unit: 'pcs',
        retail_price: new Prisma.Decimal('42.00'),
      },
    ]);
    mockPrisma.laborOperation.findMany.mockResolvedValue([]);
    const reviewed = await service.resolvePlan('tenant-1', 'site-1', {
      position_lines: [{ catalog_item_id: catalogId, quantity_milli: 1000 }],
    });
    const payload = {
      position_lines: [{ catalog_item_id: catalogId, quantity_milli: 1000 }],
      position_plan: service.toPayloadPositionPlan(reviewed!),
    };
    mockPrisma.catalogItem.findMany.mockResolvedValue([
      {
        id: catalogId,
        sku: 'OIL',
        name: 'Engine oil',
        unit: 'pcs',
        retail_price: new Prisma.Decimal('45.00'),
      },
    ]);
    const stored = service.parseStoredPlan(payload);
    const recomputed = await service.resolvePlan(
      'tenant-1',
      'site-1',
      payload,
      {
        forApplyStaleCheck: true,
      },
    );
    expect(() => service.assertStoredPlanMatches(stored, recomputed)).toThrow(
      ConflictException,
    );
  });

  it('applies a two-line plan once and fulfills deferred parts on intake without duplicating tasks', async () => {
    const laborId = '00000000-0000-4000-8000-000000000010';
    const catalogId = '00000000-0000-4000-8000-000000000099';
    const plan = {
      version: 1,
      fingerprint: 'fp',
      lines: [
        {
          kind: 'LABOR' as const,
          laborOperationId: laborId,
          catalogItemId: null,
          description: 'Service',
          quantity: '1.000',
          unit: 'h',
          unitPriceCents: 9000,
          netCents: 9000,
          reservation: 'not_applicable' as const,
        },
        {
          kind: 'PART' as const,
          laborOperationId: null,
          catalogItemId: catalogId,
          description: 'Filter',
          quantity: '1.000',
          unit: 'pcs',
          unitPriceCents: 1000,
          netCents: 1000,
          reservation: 'unbooked' as const,
        },
      ],
    };
    const taskCreates: unknown[] = [];
    const lineCreates: unknown[] = [];
    const tx = {
      workshopOrder: { findFirst: vi.fn().mockResolvedValue(null) },
      catalogItem: {
        findMany: vi.fn((args?: { where?: { id?: { in?: string[] } } }) =>
          Promise.resolve(pricedCatalogRows(args?.where, '10.00')),
        ),
      },
      standardFee: { findFirst: vi.fn().mockResolvedValue(null) },
      workshopTask: {
        count: vi.fn().mockResolvedValue(0),
        findMany: vi.fn().mockResolvedValue([]),
        create: vi.fn(async (args) => {
          taskCreates.push(args);
          return { id: `task-${taskCreates.length}` };
        }),
      },
      workshopTaskLineItem: {
        create: vi.fn(async (args) => {
          lineCreates.push(args);
          return { id: `line-${lineCreates.length}` };
        }),
        // The core charge lookup (AUT-644) finds no exchange part here.
        findMany: vi.fn(async (args: { where?: object }) =>
          args.where && 'line_kind' in args.where
            ? []
            : [
                {
                  id: 'line-2',
                  catalog_item_id: catalogId,
                  quantity: new Prisma.Decimal('1'),
                  parts_reservations: [],
                },
              ],
        ),
        updateMany: vi.fn(),
      },
      inventoryStock: {
        findMany: vi.fn().mockResolvedValue([
          {
            catalog_item_id: catalogId,
            location_id: 'loc-1',
            quantity_on_hand: new Prisma.Decimal('5'),
            quantity_reserved: new Prisma.Decimal('0'),
          },
        ]),
      },
    };
    const atp = {};
    const planService = new WorkshopPositionPlanService(
      mockPrisma as never,
      atp as never,
    );
    planService['reservePartLineInTransaction'] = vi
      .fn()
      .mockResolvedValue(undefined);

    await planService.applyPlanInTransaction(
      tx as never,
      'tenant-1',
      'site-1',
      'order-1',
      'SCHEDULED',
      plan,
    );
    expect(taskCreates).toHaveLength(2);
    expect(
      lineCreates.some(
        (row) =>
          (row as { data: { deferred_part_reservation?: boolean } }).data
            .deferred_part_reservation === true,
      ),
    ).toBe(true);
    expect(tx.inventoryStock.findMany).not.toHaveBeenCalled();

    await planService.fulfillDeferredReservationsOnIntake(
      tx as never,
      'tenant-1',
      'site-1',
      'order-1',
    );
    expect(tx.workshopTask.create).toHaveBeenCalledTimes(2);
    expect(tx.inventoryStock.findMany).toHaveBeenCalledTimes(1);
    expect(tx.workshopTaskLineItem.updateMany).toHaveBeenCalled();
    // AUT-3915: a removed (cancelled) part takes no reservation; a line without a status still does.
    expect(tx.workshopTaskLineItem.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          OR: [
            { part_execution_status: null },
            { part_execution_status: { not: 'CANCELLED' } },
          ],
        }),
      }),
    );
  });

  it('rolls back apply when the last reserved part line cannot be stocked', async () => {
    const catalogId = '00000000-0000-4000-8000-000000000099';
    const plan = {
      version: 1,
      fingerprint: 'fp',
      lines: [
        {
          kind: 'PART' as const,
          laborOperationId: null,
          catalogItemId: catalogId,
          description: 'Filter',
          quantity: '1.000',
          unit: 'pcs',
          unitPriceCents: 1000,
          netCents: 1000,
          reservation: 'reserved' as const,
        },
        {
          kind: 'PART' as const,
          laborOperationId: null,
          catalogItemId: catalogId,
          description: 'Bolt',
          quantity: '2.000',
          unit: 'pcs',
          unitPriceCents: 500,
          netCents: 1000,
          reservation: 'reserved' as const,
        },
      ],
    };
    const tx = {
      workshopOrder: { findFirst: vi.fn().mockResolvedValue(null) },
      catalogItem: {
        findMany: vi.fn((args?: { where?: { id?: { in?: string[] } } }) =>
          Promise.resolve(pricedCatalogRows(args?.where, '10.00')),
        ),
      },
      standardFee: { findFirst: vi.fn().mockResolvedValue(null) },
      workshopTask: {
        count: vi.fn().mockResolvedValue(0),
        create: vi.fn(async () => ({ id: 'task-1' })),
      },
      workshopTaskLineItem: {
        create: vi
          .fn()
          .mockResolvedValueOnce({ id: 'line-1' })
          .mockResolvedValueOnce({ id: 'line-2' }),
        findMany: vi.fn(async () => []),
      },
      inventoryStock: {
        findMany: vi.fn().mockResolvedValue([
          {
            catalog_item_id: catalogId,
            location_id: 'loc-1',
            quantity_on_hand: new Prisma.Decimal('1'),
            quantity_reserved: new Prisma.Decimal('0'),
          },
        ]),
      },
    };
    const reserveSpy = vi.fn<(...args: Parameters<ReservePartLine>) => Promise<void>>(
      async (_tx, _t, _s, _lineId, _cat, quantity) => {
        if (quantity.toNumber() > 1) {
          throw new ConflictException({
            code: 'INSUFFICIENT_STOCK',
            message: 'Insufficient stock to reserve the planned part line',
          });
        }
      },
    );
    service['reservePartLineInTransaction'] = reserveSpy;

    await expect(
      service.applyPlanInTransaction(
        tx as never,
        'tenant-1',
        'site-1',
        'order-1',
        'SCHEDULED',
        plan,
      ),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(reserveSpy).toHaveBeenCalledTimes(2);
  });
});
