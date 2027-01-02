import { describe, expect, it, vi } from 'vitest';
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { LocationType } from '@prisma/client';
import {
  createStorageLocation,
  normalizeLocationCode,
  updateStorageLocation,
} from './location-mutation.helpers.js';

const scope = { tenantId: 'tenant-1', siteId: 'site-wien' };

type Row = Record<string, unknown>;

function buildPrisma(
  rows: Row[],
  stockCounts: Record<string, number> = {},
  withCreate = false,
) {
  const matches = (row: Row, where: Row) =>
    Object.entries(where).every(([key, value]) => {
      if (value && typeof value === 'object' && 'in' in value) {
        return (value as { in: unknown[] }).in.includes(row[key]);
      }
      return row[key] === value;
    });
  const storageLocation = {
    findFirst: vi.fn(({ where }: { where: Row }) =>
      Promise.resolve(rows.find((row) => matches(row, where)) ?? null),
    ),
    findMany: vi.fn(({ where }: { where: Row }) =>
      Promise.resolve(rows.filter((row) => matches(row, where))),
    ),
    updateMany: vi.fn(
      ({ where, data }: { where: Row; data: Record<string, unknown> }) => {
        const hits = rows.filter((row) => matches(row, where));
        for (const row of hits) {
          for (const [key, value] of Object.entries(data)) {
            if (value !== undefined) row[key] = value;
          }
        }
        return Promise.resolve({ count: hits.length });
      },
    ),
  };
  const creatable = withCreate
    ? {
        create: vi.fn(({ data }: { data: Row }) =>
          Promise.resolve({ id: 'new', ...data }),
        ),
      }
    : {};
  const inventoryStock = {
    count: vi.fn(({ where }: { where: { location_id: string } }) =>
      Promise.resolve(stockCounts[where.location_id] ?? 0),
    ),
  };
  return {
    storageLocation: { ...storageLocation, ...creatable },
    inventoryStock,
  } as never;
}

const base = { tenant_id: 'tenant-1', site_id: 'site-wien', deletedAt: null };

function fixture(): Row[] {
  return [
    {
      ...base,
      id: 'wh-1',
      code: 'WH-1',
      name: 'Hauptlager',
      type: LocationType.warehouse,
      parent_id: null,
      is_system: false,
      is_active: true,
    },
    {
      ...base,
      id: 'wh-2',
      code: 'WH-2',
      name: 'Zweitlager',
      type: LocationType.warehouse,
      parent_id: null,
      is_system: false,
      is_active: true,
    },
    {
      ...base,
      id: 'shelf-1',
      code: 'R-1',
      name: 'Regal 1',
      type: LocationType.shelf,
      parent_id: 'wh-1',
      is_system: false,
      is_active: true,
    },
    {
      ...base,
      id: 'bin-1',
      code: 'F-1',
      name: 'Fach 1',
      type: LocationType.bin,
      parent_id: 'shelf-1',
      is_system: false,
      is_active: true,
    },
  ];
}

describe('updateStorageLocation (AUT-2163)', () => {
  it('renames a location and keeps the code check scoped to the site', async () => {
    const rows = fixture();
    const updated = await updateStorageLocation(
      buildPrisma(rows),
      scope,
      'shelf-1',
      {
        name: 'Regal 1 (neu)',
      },
    );
    expect(updated.name).toBe('Regal 1 (neu)');
  });

  it('rejects a code that another location of the site already uses', async () => {
    await expect(
      updateStorageLocation(buildPrisma(fixture()), scope, 'shelf-1', {
        code: 'wh-2',
      }),
    ).rejects.toMatchObject({
      response: { code: 'LOCATION_CODE_EXISTS', field: 'code' },
    });
  });

  it('moves a shelf to another warehouse', async () => {
    const rows = fixture();
    const updated = await updateStorageLocation(
      buildPrisma(rows),
      scope,
      'shelf-1',
      {
        parentId: 'wh-2',
      },
    );
    expect(updated.parent_id).toBe('wh-2');
  });

  it('rejects a move under a parent of the wrong type', async () => {
    await expect(
      updateStorageLocation(buildPrisma(fixture()), scope, 'shelf-1', {
        parentId: 'bin-1',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects a move under an inactive parent', async () => {
    const rows = fixture();
    rows[1].is_active = false;
    await expect(
      updateStorageLocation(buildPrisma(rows), scope, 'shelf-1', {
        parentId: 'wh-2',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('renames a sub-location below an inactive parent when the parent stays unchanged', async () => {
    const rows = fixture();
    rows[0].is_active = false;
    rows[2].is_active = false;
    const updated = await updateStorageLocation(
      buildPrisma(rows),
      scope,
      'shelf-1',
      { name: 'Regal 1 (neu)', parentId: 'wh-1' },
    );
    expect(updated.name).toBe('Regal 1 (neu)');
    expect(updated.is_active).toBe(false);
  });

  it('deactivates a location together with its sub-locations', async () => {
    const rows = fixture();
    await updateStorageLocation(buildPrisma(rows), scope, 'shelf-1', {
      isActive: false,
    });
    expect(rows.map((row) => row.is_active)).toEqual([
      true,
      true,
      false,
      false,
    ]);
  });

  it('reactivates a location when its parent is active', async () => {
    const rows = fixture();
    rows[2].is_active = false;
    const updated = await updateStorageLocation(
      buildPrisma(rows),
      scope,
      'shelf-1',
      {
        isActive: true,
      },
    );
    expect(updated.is_active).toBe(true);
  });

  it('refuses to reactivate below an inactive parent', async () => {
    const rows = fixture();
    rows[0].is_active = false;
    rows[2].is_active = false;
    await expect(
      updateStorageLocation(buildPrisma(rows), scope, 'shelf-1', {
        isActive: true,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('does not touch locations of another site or system locations', async () => {
    const rows = fixture();
    rows[0].is_system = true;
    await expect(
      updateStorageLocation(buildPrisma(rows), scope, 'wh-1', { name: 'x' }),
    ).rejects.toBeInstanceOf(ConflictException);
    await expect(
      updateStorageLocation(
        buildPrisma(rows),
        { tenantId: 'tenant-1', siteId: 'site-graz' },
        'wh-2',
        { name: 'x' },
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('location code normalisation (AUT-2152)', () => {
  it('trims and upper-cases codes', () => {
    expect(normalizeLocationCode('  zzacc-l ')).toBe('ZZACC-L');
  });

  it('stores the upper-case code on create', async () => {
    const create = vi.fn().mockResolvedValue({ id: 'l1' });
    const prisma = {
      storageLocation: {
        findFirst: vi.fn().mockResolvedValue(null),
        create,
      },
    };
    await createStorageLocation(prisma as never, scope, {
      name: 'Acc',
      code: ' zzacc-l',
      type: LocationType.warehouse,
    });
    expect(prisma.storageLocation.findFirst).toHaveBeenCalledWith({
      where: {
        tenant_id: 'tenant-1',
        site_id: 'site-wien',
        code: 'ZZACC-L',
        deletedAt: null,
      },
    });
    expect(create).toHaveBeenCalledWith({
      data: expect.objectContaining({ code: 'ZZACC-L' }),
    });
  });

  it('rejects a differently cased duplicate with a 409 field error', async () => {
    const prisma = {
      storageLocation: {
        findFirst: vi.fn().mockResolvedValue({ id: 'existing' }),
        create: vi.fn(),
      },
    };
    const attempt = createStorageLocation(prisma as never, scope, {
      name: 'Acc',
      code: 'zzacc-l',
      type: LocationType.warehouse,
    });
    await expect(attempt).rejects.toBeInstanceOf(ConflictException);
    await expect(attempt).rejects.toMatchObject({
      response: { code: 'LOCATION_CODE_EXISTS', field: 'code' },
    });
    expect(prisma.storageLocation.create).not.toHaveBeenCalled();
  });

  it.each(['ä!', 'A B', 'qa24 r8 fach 3 ä!'])(
    'rejects code %j on create with a field error and stores nothing (AUT-2565)',
    async (code) => {
      const prisma = {
        storageLocation: { findFirst: vi.fn(), create: vi.fn() },
      };
      await expect(
        createStorageLocation(prisma as never, scope, {
          name: 'X',
          code,
          type: LocationType.warehouse,
        }),
      ).rejects.toMatchObject({
        response: {
          code: 'LOCATION_CODE_INVALID_CHARS',
          field_issues: [
            { field: 'code', code: 'LOCATION_CODE_INVALID_CHARS' },
          ],
        },
      });
      expect(prisma.storageLocation.create).not.toHaveBeenCalled();
    },
  );

  it('rejects a changed code with invalid characters on update', async () => {
    await expect(
      updateStorageLocation(buildPrisma(fixture()), scope, 'shelf-1', {
        code: 'a b!',
      }),
    ).rejects.toMatchObject({
      response: { code: 'LOCATION_CODE_INVALID_CHARS' },
    });
  });

  it('keeps a legacy code with invalid characters editable when it is unchanged', async () => {
    const rows = fixture();
    rows.find((r) => r.id === 'shelf-1')!.code = 'ALT CODE Ä';
    const updated = await updateStorageLocation(
      buildPrisma(rows),
      scope,
      'shelf-1',
      { name: 'Neu', code: 'ALT CODE Ä' },
    );
    expect(updated.name).toBe('Neu');
  });

  it('keeps a legacy lower-case code with invalid characters editable', async () => {
    const rows = fixture();
    rows.find((r) => r.id === 'shelf-1')!.code = 'alt ä';
    const updated = await updateStorageLocation(
      buildPrisma(rows),
      scope,
      'shelf-1',
      { name: 'Neu', code: 'ALT Ä' },
    );
    expect(updated.name).toBe('Neu');
  });
});

describe('type change invariants (AUT-2555)', () => {
  it('rejects a shelf that becomes a bin while it still has a sub-location', async () => {
    const rows = fixture();
    await expect(
      updateStorageLocation(buildPrisma(rows), scope, 'shelf-1', {
        type: LocationType.bin,
      }),
    ).rejects.toMatchObject({
      response: { code: 'LOCATION_PARENT_TYPE_INVALID' },
    });
    expect(rows.find((r) => r.id === 'shelf-1')?.type).toBe(LocationType.shelf);
  });

  it('rejects a bin with stock that changes to a type that cannot hold stock', async () => {
    const rows = fixture();
    await expect(
      updateStorageLocation(buildPrisma(rows, { 'bin-1': 3 }), scope, 'bin-1', {
        type: LocationType.aisle,
        parentId: 'wh-1',
      }),
    ).rejects.toMatchObject({
      status: 409,
      response: { code: 'LOCATION_HAS_STOCK', stockCount: '3' },
    });
    expect(rows.find((r) => r.id === 'bin-1')?.type).toBe(LocationType.bin);
  });

  it('lets an empty bin change to a type that cannot hold stock', async () => {
    const updated = await updateStorageLocation(
      buildPrisma(fixture()),
      scope,
      'bin-1',
      { type: LocationType.aisle, parentId: 'wh-1' },
    );
    expect(updated.type).toBe(LocationType.aisle);
  });

  it('rejects a warehouse under a parent', async () => {
    await expect(
      updateStorageLocation(buildPrisma(fixture()), scope, 'shelf-1', {
        type: LocationType.warehouse,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('location codes of deleted locations (AUT-2555)', () => {
  const withDeleted = (): Row[] => [
    ...fixture(),
    {
      ...base,
      id: 'bin-old',
      code: 'F-OLD',
      name: 'Altes Fach',
      type: LocationType.bin,
      parent_id: 'shelf-1',
      is_system: false,
      is_active: true,
      deletedAt: new Date('2026-01-01T00:00:00Z'),
    },
  ];

  it('creates a location with the code of a deleted one', async () => {
    const prisma = buildPrisma(withDeleted(), {}, true);
    await expect(
      createStorageLocation(prisma, scope, {
        name: 'Neu',
        code: 'f-old',
        type: LocationType.bin,
        parentId: 'shelf-1',
      }),
    ).resolves.toMatchObject({ code: 'F-OLD' });
  });

  it('still rejects the code of an active location', async () => {
    await expect(
      createStorageLocation(buildPrisma(withDeleted()), scope, {
        name: 'Neu',
        code: 'f-1',
        type: LocationType.bin,
        parentId: 'shelf-1',
      }),
    ).rejects.toMatchObject({ response: { code: 'LOCATION_CODE_EXISTS' } });
  });
});
