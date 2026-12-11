import type { Prisma } from '@prisma/client';
import { normalizePlate } from '../vehicle/vehicle-plate.util.js';
import { buildTyreSetListWhere } from './tyre-set-list.query.js';

const TENANT_ID = '11111111-1111-4111-8111-111111111111';
const SITE_ID = '22222222-2222-4222-8222-222222222222';
const PLATE = 'W-471-TS';

describe('buildTyreSetListWhere', () => {
  const whereFor = (status?: string) =>
    buildTyreSetListWhere('tenant-1', 'site-1', {
      status: status as never,
    });

  it('includes legacy RETURNED rows in the Am Fahrzeug filter', () => {
    expect(whereFor('ON_VEHICLE').status).toEqual({
      in: ['ON_VEHICLE', 'RETURNED'],
    });
  });

  it.each(['RETURNED', 'IN_STORAGE', 'NEW', 'DISPOSED'] as const)(
    'matches %s exactly',
    (status) => {
      expect(whereFor(status).status).toBe(status);
    },
  );

  it('does not constrain status when the filter is empty', () => {
    expect(whereFor().status).toBeUndefined();
  });
});

function vehicleClauses(vehicleSearch: string): Prisma.VehicleWhereInput[] {
  const clauses = buildTyreSetListWhere(TENANT_ID, SITE_ID, {
    vehicleSearch,
  }).vehicle?.OR;
  return clauses ?? [];
}

function containsNormalized(vehicleSearch: string) {
  return vehicleClauses(vehicleSearch).filter(
    (clause) => clause.plate_normalized !== undefined,
  );
}

describe('buildTyreSetListWhere vehicleSearch', () => {
  it.each([
    ['plate typed with spaces', 'W 471 TS'],
    ['lower case with hyphen', 'w-471-ts'],
    ['no separators', 'W471TS'],
    ['trailing separator', 'W 471 TS -'],
  ])('matches %s on the normalised plate', (_label, vehicleSearch) => {
    expect(containsNormalized(vehicleSearch)).toEqual([
      { plate_normalized: { contains: normalizePlate(PLATE) } },
    ]);
  });

  it('keeps matching the raw plate and the vin', () => {
    expect(vehicleClauses('W 471 TS')).toEqual(
      expect.arrayContaining([
        { plate: { contains: 'W 471 TS', mode: 'insensitive' } },
        { vin: { contains: 'W 471 TS', mode: 'insensitive' } },
      ]),
    );
  });

  it.each([
    ['empty', ''],
    ['only hyphens', ' - '],
    ['only dots', '..'],
  ])(
    'does not filter the list for a term that is %s',
    (_label, vehicleSearch) => {
      expect(
        buildTyreSetListWhere(TENANT_ID, SITE_ID, { vehicleSearch }),
      ).toEqual(buildTyreSetListWhere(TENANT_ID, SITE_ID, {}));
    },
  );

  it('keeps tenant and site scoping next to the vehicle filter', () => {
    const where = buildTyreSetListWhere(TENANT_ID, SITE_ID, {
      vehicleSearch: PLATE,
    });
    expect(where.tenant_id).toBe(TENANT_ID);
    expect(where.site_id).toBe(SITE_ID);
  });

  it.each([
    ['TS-000042', { equals: 'TS-000042' }],
    ['ts-42', { equals: 'TS-000042' }],
    ['TS42', { equals: 'TS-000042' }],
    ['TS-', { contains: 'TS-', mode: 'insensitive' }],
  ])('maps the number search %s to a number filter', (search, expected) => {
    expect(buildTyreSetListWhere(TENANT_ID, SITE_ID, { search }).number).toEqual(
      expected,
    );
  });

  describe('feeOpen filter (AUT-2099)', () => {
    it('keeps stored sets not billed for the current season', () => {
      const where = buildTyreSetListWhere(TENANT_ID, SITE_ID, { feeOpen: true }, '2026-W');
      expect(where.AND).toEqual([
        { status: 'IN_STORAGE' },
        { OR: [{ storage_fee_period: null }, { storage_fee_period: { not: '2026-W' } }] },
      ]);
      expect(where.tenant_id).toBe(TENANT_ID);
    });

    it('matches nothing while no fee is configured', () => {
      expect(buildTyreSetListWhere(TENANT_ID, SITE_ID, { feeOpen: true }, null).id).toEqual({
        in: [],
      });
    });

    it('does not filter without feeOpen', () => {
      expect(buildTyreSetListWhere(TENANT_ID, SITE_ID, {}, '2026-W').AND).toBeUndefined();
    });
  });
});
