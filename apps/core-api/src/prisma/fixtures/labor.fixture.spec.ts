import { describe, expect, it, vi } from 'vitest';
import {
  LABOR_CATEGORIES_TO_SEED,
  LABOR_OPERATION_DEFS,
  seedLabor,
  resolveCategoryId,
} from './labor.fixture.js';

describe('seedLabor', () => {
  it('resolves category id from operation code prefix', () => {
    const categoryByPrefix = {
      ENG: 'cat-eng',
      BRK: 'cat-brk',
    };

    expect(resolveCategoryId('ENG-001', categoryByPrefix)).toBe('cat-eng');
    expect(resolveCategoryId('BRK-002', categoryByPrefix)).toBe('cat-brk');
    expect(resolveCategoryId('UNKNOWN-999', categoryByPrefix)).toBeNull();
  });

  it('batches labor operations and optimizes categorization via updateMany', async () => {
    const upsertedOps: string[] = [];
    const updateManyCalls: any[] = [];

    const mockPrisma: any = {
      laborCategory: {
        findFirst: vi.fn().mockResolvedValue(null),
        updateMany: vi.fn().mockResolvedValue({ count: 0 }),
        upsert: vi.fn().mockImplementation(async ({ create }) => ({
          id: `cat-${create.name.toLowerCase()}`,
          name: create.name,
        })),
      },
      laborOperation: {
        upsert: vi.fn().mockImplementation(async ({ create }) => {
          upsertedOps.push(create.code);
          return { id: `op-${create.code}`, ...create };
        }),
        updateMany: vi.fn().mockImplementation(async (args) => {
          updateManyCalls.push(args);
          return { count: 1 };
        }),
        findFirst: vi.fn().mockImplementation(async ({ where }) => ({
          id: `op-${where.code}`,
          code: where.code,
        })),
      },
      laborFitment: {
        findFirst: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockResolvedValue({ id: 'fitment-1' }),
      },
    };

    const result = await seedLabor(mockPrisma, 'tenant-1');

    expect(result.categoryRecords).toHaveLength(6);
    expect(upsertedOps).toHaveLength(25);
    // updateMany is called per prefix (6 times) instead of serial loop
    expect(updateManyCalls).toHaveLength(6);
    expect(mockPrisma.laborFitment.create).toHaveBeenCalledTimes(2);
  });

  it('seeds the default hourly rate on every category create and update', async () => {
    const categoryUpserts: any[] = [];
    const mockPrisma: any = {
      laborCategory: {
        findFirst: vi.fn().mockResolvedValue(null),
        updateMany: vi.fn().mockResolvedValue({ count: 0 }),
        upsert: vi.fn().mockImplementation(async (args) => {
          categoryUpserts.push(args);
          return { id: `cat-${args.create.name}`, name: args.create.name };
        }),
      },
      laborOperation: {
        upsert: vi.fn().mockResolvedValue({ id: 'operation-1' }),
        updateMany: vi.fn().mockResolvedValue({ count: 0 }),
        findFirst: vi.fn().mockResolvedValue(null),
      },
      laborFitment: {
        findFirst: vi.fn().mockResolvedValue(null),
        create: vi.fn(),
      },
    };

    await seedLabor(mockPrisma, 'tenant-1');

    expect(categoryUpserts).toHaveLength(6);
    expect(categoryUpserts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          create: expect.objectContaining({ default_hourly_rate: 95.0 }),
          update: expect.objectContaining({ default_hourly_rate: 95.0 }),
        }),
      ]),
    );
    expect(
      categoryUpserts.every(
        ({ create, update }) =>
          create.default_hourly_rate === 95.0 &&
          update.default_hourly_rate === 95.0,
      ),
    ).toBe(true);
  });

  it('seeds German labour names so German search terms match', () => {
    const descriptions = LABOR_OPERATION_DEFS.map((op) => op.description);
    expect(descriptions).toContain('Bremsbeläge vorne wechseln');
    expect(descriptions).toContain('Ölwechsel inkl. Ölfilter');
    expect(LABOR_CATEGORIES_TO_SEED.map((c) => c.name)).toEqual([
      'Motor',
      'Bremsen',
      'Elektrik',
      'Fahrwerk',
      'Getriebe',
      'Service',
    ]);
  });

  it('renames legacy English categories in place, scoped to the seeded tenant', async () => {
    const updateMany = vi.fn().mockResolvedValue({ count: 1 });
    const mockPrisma: any = {
      laborCategory: {
        findFirst: vi.fn().mockResolvedValue(null),
        updateMany,
        upsert: vi
          .fn()
          .mockImplementation(async ({ create }) => ({
            id: create.name,
            name: create.name,
          })),
      },
      laborOperation: {
        upsert: vi.fn().mockResolvedValue({ id: 'op' }),
        updateMany: vi.fn().mockResolvedValue({ count: 0 }),
        findFirst: vi.fn().mockResolvedValue(null),
      },
      laborFitment: {
        findFirst: vi.fn().mockResolvedValue(null),
        create: vi.fn(),
      },
    };
    await seedLabor(mockPrisma, 'tenant-1');
    expect(updateMany).toHaveBeenCalledWith({
      where: { tenant_id: 'tenant-1', name: 'Brakes' },
      data: { name: 'Bremsen' },
    });
  });
});
