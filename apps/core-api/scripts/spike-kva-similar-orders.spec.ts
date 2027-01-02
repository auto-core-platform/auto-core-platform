import { describe, expect, it } from 'vitest';
import {
  assertDbSpikeAllowed,
  buildFixtureDataset,
  countCompletedOrdersWithLaborFromStore,
  evaluateSimilarOrderMatches,
  parseSpikeKvaArgv,
  type CompletedOrderCountStore,
  type CompletedOrderSummary,
} from './spike-kva-similar-orders.js';

const AS_OF = new Date('2026-12-01T12:00:00.000Z');

function makeOrder(
  id: string,
  overrides: Partial<CompletedOrderSummary> = {},
): CompletedOrderSummary {
  return {
    id,
    status: 'COMPLETED',
    createdAt: new Date('2026-10-15T10:00:00.000Z'),
    vehicleMake: 'Volkswagen',
    laborLines: [
      {
        laborOperationId: 'op-oil-service',
        itemNo: 'AW-OIL-01',
        quantity: 1.5,
        unitPrice: 120,
      },
    ],
    ...overrides,
  };
}

describe('spike-kva-similar-orders (AUT-1146)', () => {
  it('reports count >= 5 and emits read-only summary when 10 similar completed labour jobs exist', () => {
    const orders = buildFixtureDataset('above-gate', AS_OF);

    const result = evaluateSimilarOrderMatches(orders, {
      vehicleMake: 'Volkswagen',
      laborOperationId: 'op-oil-service',
      itemNo: 'AW-OIL-01',
      asOf: AS_OF,
    });

    expect(result.matchCount).toBe(10);
    expect(result.matchCount).toBeGreaterThanOrEqual(5);
    expect(result.gateStatus).toBe('MEETS_GATE');
    expect(result.proposal).toEqual({
      sampleSize: 10,
      medianQuantity: 1.5,
      medianUnitPrice: 120,
      minUnitPrice: 120,
      maxUnitPrice: 120,
    });
  });

  it('reports BELOW_GATE and emits no proposal when fewer than 5 matches exist', () => {
    const orders = buildFixtureDataset('below-gate', AS_OF);

    const result = evaluateSimilarOrderMatches(orders, {
      vehicleMake: 'Volkswagen',
      laborOperationId: 'op-oil-service',
      itemNo: 'AW-OIL-01',
      asOf: AS_OF,
    });

    expect(result.matchCount).toBeLessThan(5);
    expect(result.gateStatus).toBe('BELOW_GATE');
    expect(result.proposal).toBeNull();
  });

  it('excludes non-completed orders, stale orders outside window, other makes, and other operations', () => {
    const staleDate = new Date('2024-01-01T10:00:00.000Z');
    const orders: CompletedOrderSummary[] = [
      makeOrder('match-1', { status: 'COMPLETED' }),
      makeOrder('match-2', { status: 'INVOICED', vehicleMake: ' volkswagen ' }),
      makeOrder('non-completed', { status: 'IN_PROGRESS' }),
      makeOrder('stale', { createdAt: staleDate }),
      makeOrder('other-make', { vehicleMake: 'BMW' }),
      makeOrder('other-op', {
        laborLines: [
          {
            laborOperationId: 'op-brakes',
            itemNo: 'AW-BRK-01',
            quantity: 2,
            unitPrice: 140,
          },
        ],
      }),
      makeOrder('no-labor', { laborLines: [] }),
    ];

    const result = evaluateSimilarOrderMatches(orders, {
      vehicleMake: 'Volkswagen',
      laborOperationId: 'op-oil-service',
      itemNo: 'AW-OIL-01',
      asOf: AS_OF,
      windowDays: 365,
    });

    expect(result.completedOrdersWithLaborCount).toBe(5);
    expect(result.matchCount).toBe(2);
    expect(result.gateStatus).toBe('BELOW_GATE');
    expect(result.proposal).toBeNull();
  });

  it('falls back to normalized itemNo only when laborOperationId is absent on both query and line', () => {
    const orders: CompletedOrderSummary[] = [
      makeOrder('item-match-1', {
        vehicleMake: '  AUDI ',
        laborLines: [
          { laborOperationId: null, itemNo: ' aw-oil-01 ', quantity: 1, unitPrice: 100 },
        ],
      }),
      makeOrder('item-match-2', {
        vehicleMake: 'audi',
        laborLines: [
          { laborOperationId: undefined, itemNo: 'AW-OIL-01', quantity: 2, unitPrice: 110 },
        ],
      }),
      // Has laborOperationId set -> belongs to op: bucket, not item: bucket
      makeOrder('op-bucket-order', {
        vehicleMake: 'Audi',
        laborLines: [
          { laborOperationId: 'op-oil-service', itemNo: 'AW-OIL-01', quantity: 1, unitPrice: 120 },
        ],
      }),
    ];

    const result = evaluateSimilarOrderMatches(orders, {
      vehicleMake: 'Audi',
      itemNo: 'AW-OIL-01',
      asOf: AS_OF,
    });

    expect(result.matchCount).toBe(2);
    expect(result.gateStatus).toBe('BELOW_GATE');
  });

  it('counts completed orders with labour lines using tenant-scoped read-only count queries only', async () => {
    const countCalls: Array<{ where: Record<string, unknown> }> = [];
    const store: CompletedOrderCountStore = {
      workshopOrder: {
        count: async (args) => {
          countCalls.push(args);
          return countCalls.length === 1 ? 42 : 35;
        },
      },
    };

    const counts = await countCompletedOrdersWithLaborFromStore(store, {
      tenantId: 'tenant-pilot-uuid',
    });

    expect(counts).toEqual({
      totalCompletedOrders: 42,
      completedOrdersWithLabor: 35,
    });
    expect(countCalls).toHaveLength(2);
    expect(countCalls[0].where).toEqual({
      tenant_id: 'tenant-pilot-uuid',
      status: { in: ['COMPLETED', 'INVOICED'] },
    });
    expect(countCalls[1].where).toEqual({
      tenant_id: 'tenant-pilot-uuid',
      status: { in: ['COMPLETED', 'INVOICED'] },
      tasks: {
        some: {
          line_items: {
            some: {
              type: 'LABOR',
            },
          },
        },
      },
    });
  });

  it('refuses database execution when running in CI', () => {
    expect(() => assertDbSpikeAllowed({ CI: 'true' })).toThrow(
      /Refusing to run DB spike in CI/i,
    );
    expect(() => assertDbSpikeAllowed({ CI: 'false' })).not.toThrow();
  });

  it('parses CLI arguments for fixture and tenant-id modes', () => {
    expect(parseSpikeKvaArgv(['node', 'script.ts'])).toEqual({
      fixture: 'above-gate',
      tenantId: undefined,
    });
    expect(
      parseSpikeKvaArgv(['node', 'script.ts', '--fixture=below-gate']),
    ).toEqual({
      fixture: 'below-gate',
      tenantId: undefined,
    });
    expect(
      parseSpikeKvaArgv(['node', 'script.ts', '--tenant-id', 't-123']),
    ).toEqual({
      fixture: undefined,
      tenantId: 't-123',
    });
  });
});
