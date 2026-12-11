import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { LocationType } from '@prisma/client';
import { updateStorageLocation } from './location-mutation.helpers.js';

const scope = { tenantId: 'tenant-1', siteId: 'site-wien' };

type Row = Record<string, unknown>;

function buildPrisma(rows: Row[]) {
  const matches = (row: Row, where: Row) =>
    Object.entries(where).every(([key, value]) => {
      if (value && typeof value === 'object' && 'in' in value) {
        return (value as { in: unknown[] }).in.includes(row[key]);
      }
      return row[key] === value;
    });
  const storageLocation = {
    findFirst: jest.fn(({ where }: { where: Row }) =>
      Promise.resolve(rows.find((row) => matches(row, where)) ?? null),
    ),
    findMany: jest.fn(({ where }: { where: Row }) =>
      Promise.resolve(rows.filter((row) => matches(row, where))),
    ),
    updateMany: jest.fn(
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
  return { storageLocation } as never;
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
        code: 'WH-2',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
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
