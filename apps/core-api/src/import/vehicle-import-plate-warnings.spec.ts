import { describe, expect, it, vi } from 'vitest';
import { ImportRowAction } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { ParsedCsv } from './csv-parse.util.js';
import type { ImportDryRunInput } from './import-type-handler.js';
import { FilePlateIndex } from './vehicle-import-plate-warnings.js';
import { planVehicleDryRun } from './vehicle-import.dry-run.js';

const VIN = '1HGCM82633A004352';
const mapping = {
  external_id: 'id',
  plate: 'plate',
  make: 'make',
  model: 'model',
  year: 'year',
};
const headers = Object.values(mapping);

const golf = {
  id: 'vehicle-golf',
  make: 'VW',
  model: 'Golf',
  year: 2019,
  vin: VIN as string | null,
  plate: 'W-123UA',
  mileage: null,
  color: null,
  key_number: null,
  customer_id: null,
};

function csv(rows: [string, string][]): ParsedCsv {
  return {
    headers,
    rows: rows.map(([id, plate]) => [id, plate, 'Audi', 'A4', '2020']),
    delimiter: ';',
    sha256: 'file-sha',
  };
}

function setup(
  vehicles: (typeof golf)[] = [golf],
  mappings: Record<string, string>[] = [],
) {
  const findVehicles = vi.fn(() => Promise.resolve(vehicles));
  const prisma = {
    externalIdMapping: { findMany: () => Promise.resolve(mappings) },
    vehicle: { findMany: findVehicles },
    brand: { findMany: () => Promise.resolve([]) },
    vehicleMakeAlias: { findMany: () => Promise.resolve([]) },
  } as unknown as PrismaService;
  const plan = (
    rows: [string, string][],
    input: Partial<ImportDryRunInput> = {},
  ) =>
    planVehicleDryRun(
      prisma,
      {
        tenantId: 'tenant-1',
        sourceSystem: 'legacy',
        mapping,
        options: { allow_missing_vin: true, update_existing: true },
        ...input,
      },
      csv(rows),
      new FilePlateIndex(),
    );
  return { plan, findVehicles };
}

const codes = (row: { warnings: { code: string }[] }) =>
  row.warnings.map((warning) => warning.code);

describe('vehicle import plate warnings (AUT-3490)', () => {
  it('names make, model and VIN of the stored holder, however the plate is spelled', async () => {
    const { plan, findVehicles } = setup(
      [golf],
      [
        {
          entity_type: 'VEHICLE',
          external_id: 'V-1',
          entity_id: 'vehicle-other',
        },
      ],
    );
    const [row] = await plan([['V-1', 'w 123 ua']]);
    expect(findVehicles).toHaveBeenCalledWith({
      where: { tenant_id: 'tenant-1' },
    });
    expect(row.action).toBe(ImportRowAction.UPDATE);
    expect(row.errors).toEqual([]);
    expect(row.warnings).toEqual([
      expect.objectContaining({
        code: 'IMPORT_PLATE_IN_USE',
        params: { plate: 'W 123 UA', vehicle: 'VW Golf', vin: VIN },
      }),
    ]);
  });

  it('does not name the vehicle that the row itself matched', async () => {
    const { plan } = setup();
    const [row] = await plan([['V-1', 'w123ua']]);
    expect(codes(row)).toEqual(['IMPORT_MATCHED_BY_PLATE']);
  });

  it('warns on the second row of the file that names a plate', async () => {
    const { plan } = setup([]);
    const rows = await plan([
      ['V-1', 'W-5555A'],
      ['V-2', 'w5555a'],
    ]);
    expect(rows.map((row) => row.action)).toEqual([
      ImportRowAction.CREATE,
      ImportRowAction.CREATE,
    ]);
    expect(rows[0].warnings).toEqual([]);
    expect(rows[1].warnings).toEqual([
      expect.objectContaining({
        code: 'IMPORT_DUPLICATE_PLATE_IN_FILE',
        params: { plate: 'W5555A', row: '1' },
      }),
    ]);
  });

  it('finds the earlier row in another batch of a background dry run', async () => {
    const { plan } = setup([]);
    const rows = await plan([['V-3', 'W 5555 A']], {
      planBudget: { deadlineMs: Number.MAX_SAFE_INTEGER, rowNoOffset: 3 },
      fileSlices: async function* () {
        yield csv([
          ['V-1', 'W-1'],
          ['V-2', 'W-5555A'],
        ]);
        yield csv([['V-3', 'W 5555 A']]);
      },
    });
    expect(rows[0].warnings).toEqual([
      expect.objectContaining({
        code: 'IMPORT_DUPLICATE_PLATE_IN_FILE',
        params: { plate: 'W 5555 A', row: '2' },
      }),
    ]);
  });

  it('uses its own text for a holder without a VIN', async () => {
    const { plan } = setup(
      [{ ...golf, vin: null }],
      [
        {
          entity_type: 'VEHICLE',
          external_id: 'V-1',
          entity_id: 'vehicle-other',
        },
      ],
    );
    const [row] = await plan([['V-1', 'W123UA']]);
    expect(row.warnings).toEqual([
      expect.objectContaining({
        code: 'IMPORT_PLATE_IN_USE_NO_VIN',
        params: { plate: 'W123UA', vehicle: 'VW Golf' },
      }),
    ]);
  });

  it('warns for an umlaut spelling of a stored plate, as the vehicle search compares it (AUT-3640)', async () => {
    const { plan } = setup([{ ...golf, plate: 'GÜ-123AB' }]);
    const [row] = await plan([['V-1', 'GUE 123AB']]);
    expect(codes(row)).toEqual(['IMPORT_PLATE_IN_USE']);
  });

  it('stays quiet for empty and unused plates', async () => {
    const { plan } = setup();
    const rows = await plan([
      ['V-1', ''],
      ['V-2', ''],
      ['V-3', 'G-1AB'],
    ]);
    expect(rows.flatMap(codes)).toEqual([]);
  });

  it('stays quiet for a row that writes nothing', async () => {
    const { plan } = setup(
      [golf, { ...golf, id: 'vehicle-2' }],
      [{ entity_type: 'VEHICLE', external_id: 'V-1', entity_id: golf.id }],
    );
    const [row] = await plan([['V-1', 'W-123UA']], {
      options: { allow_missing_vin: true },
    });
    expect(row.action).toBe(ImportRowAction.SKIP);
    expect(codes(row)).toEqual(['IMPORT_EXISTING_NOT_UPDATED']);
  });
});
