import { Prisma } from '@prisma/client';
import { VehicleQueryBuilder } from './vehicle-query.builder.js';

describe('VehicleQueryBuilder', () => {
  const tenantId = 'tenant-123';

  describe('buildWhere vehicle kind (AUT-1758)', () => {
    const sites = ['site-wien'];
    const stockRoles = { in: ['USED', 'NEW', 'DEMO'] };

    it('matches stock only on lots of authorized sites, keeping tenant_id', () => {
      expect(
        VehicleQueryBuilder.buildWhere(tenantId, undefined, 'stock', sites),
      ).toEqual({
        tenant_id: tenantId,
        AND: [
          { decommissioned_at: null },
          {
            inventory_role: stockRoles,
            location_id: { not: null },
            site_id: { in: sites },
          },
        ],
      });
    });

    it('matches customer vehicles plus stock the caller cannot see', () => {
      expect(
        VehicleQueryBuilder.buildWhere(tenantId, undefined, 'customer', sites),
      ).toEqual({
        tenant_id: tenantId,
        AND: [
          { decommissioned_at: null },
          {
            OR: [
              { inventory_role: 'CUSTOMER' },
              {
                inventory_role: stockRoles,
                OR: [
                  { location_id: null },
                  { site_id: null },
                  { site_id: { notIn: sites } },
                ],
              },
            ],
          },
        ],
      });
    });

    it('shows only retired vehicles under decommissioned (AUT-3642)', () => {
      expect(
        VehicleQueryBuilder.buildWhere(
          tenantId,
          undefined,
          'decommissioned',
          sites,
        ),
      ).toEqual({
        tenant_id: tenantId,
        AND: [{ decommissioned_at: { not: null } }],
      });
    });

    it('adds no role filter for all or an omitted kind, only hides retired ones', () => {
      const expected = {
        tenant_id: tenantId,
        AND: [{ decommissioned_at: null }],
      };
      expect(
        VehicleQueryBuilder.buildWhere(tenantId, undefined, 'all', sites),
      ).toEqual(expected);
      expect(VehicleQueryBuilder.buildWhere(tenantId)).toEqual(expected);
    });

    it('keeps the kind in AND next to the search OR, so it cannot be widened by the search', () => {
      const where = VehicleQueryBuilder.buildWhere(
        tenantId,
        'civic',
        'stock',
        sites,
      );
      expect(where.tenant_id).toBe(tenantId);
      expect(where.AND).toEqual([
        { decommissioned_at: null },
        {
          inventory_role: stockRoles,
          location_id: { not: null },
          site_id: { in: sites },
        },
      ]);
      expect(where.OR).toEqual(
        expect.arrayContaining([
          { make: { contains: 'civic', mode: 'insensitive' } },
        ]),
      );
    });
  });

  describe('buildWhere', () => {
    it('returns tenant_id only when search is not provided', () => {
      expect(VehicleQueryBuilder.buildWhere(tenantId)).toEqual({
        tenant_id: tenantId,
        AND: [{ decommissioned_at: null }],
      });
      expect(VehicleQueryBuilder.buildWhere(tenantId, undefined)).toEqual({
        tenant_id: tenantId,
        AND: [{ decommissioned_at: null }],
      });
      expect(VehicleQueryBuilder.buildWhere(tenantId, '')).toEqual({
        tenant_id: tenantId,
        AND: [{ decommissioned_at: null }],
      });
    });

    it('builds an OR query matching vehicle attributes and customer relations when search is provided', () => {
      const search = 'civic';
      const where = VehicleQueryBuilder.buildWhere(tenantId, search);

      expect(where).toEqual({
        tenant_id: tenantId,
        AND: [{ decommissioned_at: null }],
        OR: [
          { plate_normalized: { contains: 'CIVIC' } },
          { make: { contains: search, mode: 'insensitive' } },
          { model: { contains: search, mode: 'insensitive' } },
          { plate: { contains: search, mode: 'insensitive' } },
          { vin: { contains: search, mode: 'insensitive' } },
          { engine_code: { contains: search, mode: 'insensitive' } },
          {
            customer: {
              OR: [
                { first_name: { contains: search, mode: 'insensitive' } },
                { last_name: { contains: search, mode: 'insensitive' } },
                { company_name: { contains: search, mode: 'insensitive' } },
              ],
            },
          },
        ],
      });
    });
  });

  describe('buildWhere wildcard input (AUT-1800)', () => {
    it.each(['%', '_', 'W-PK_0', 'Muster%ann'])(
      'matches %s literally in every contains filter',
      (search) => {
        const json = JSON.stringify(
          VehicleQueryBuilder.buildWhere(tenantId, search),
        );
        const escaped = JSON.stringify(search.replace(/[\\%_]/g, '\\$&')).slice(
          1,
          -1,
        );

        expect(json).toContain(`"contains":"${escaped}"`);
        expect(json).not.toContain(`"contains":"${search}"`);
      },
    );
  });

  describe('buildWhere plate and VIN normalisation (AUT-1743)', () => {
    it.each(['W 12345AB', 'w12345ab', 'W12345AB', 'W-12345AB', 'w.12345 ab'])(
      'searches plate_normalized with W12345AB for %s, scoped to the tenant',
      (search) => {
        const where = VehicleQueryBuilder.buildWhere(tenantId, search);

        expect(where.tenant_id).toBe(tenantId);
        expect(where.OR).toContainEqual({
          plate_normalized: { contains: 'W12345AB' },
        });
      },
    );

    it('also searches the VIN without spaces', () => {
      const where = VehicleQueryBuilder.buildWhere(
        tenantId,
        'VWZZZ 1234 5678 901',
      );

      expect(where.OR).toContainEqual({
        vin: { contains: 'VWZZZ12345678901', mode: 'insensitive' },
      });
    });

    it('skips the normalised filters for separator-only input', () => {
      const where = VehicleQueryBuilder.buildWhere(tenantId, '---');

      expect(where.OR).not.toContainEqual({
        plate_normalized: expect.anything(),
      });
    });
  });

  describe('buildWhere multi-word search (AUT-1744)', () => {
    it('adds an AND-over-words branch, OR over fields, scoped to the tenant', () => {
      const where = VehicleQueryBuilder.buildWhere(tenantId, 'Max  Mustermann');
      expect(where.tenant_id).toBe(tenantId);
      const branch = where.OR?.find((entry) => 'AND' in entry);
      const and = branch?.AND as Prisma.VehicleWhereInput[];
      expect(and).toHaveLength(2);
      expect(and[0].OR).toContainEqual({
        customer: {
          OR: expect.arrayContaining([
            { first_name: { contains: 'Max', mode: 'insensitive' } },
          ]),
        },
      });
      expect(and[1].OR).toContainEqual({
        customer: {
          OR: expect.arrayContaining([
            { last_name: { contains: 'Mustermann', mode: 'insensitive' } },
          ]),
        },
      });
    });

    it('maps the VW alias to Volkswagen for the make field', () => {
      const where = VehicleQueryBuilder.buildWhere(tenantId, 'VW Golf');
      const and = where.OR?.find((entry) => 'AND' in entry)
        ?.AND as Prisma.VehicleWhereInput[];
      expect(and[0].OR).toContainEqual({
        make: { contains: 'Volkswagen', mode: 'insensitive' },
      });
      expect(and[1].OR).toContainEqual({
        model: { contains: 'Golf', mode: 'insensitive' },
      });
    });

    it('caps the word branch at 5 distinct words', () => {
      const search = Array.from({ length: 20 }, (_, i) => `w${i}`).join(' ');
      const where = VehicleQueryBuilder.buildWhere(tenantId, search);
      const and = where.OR?.find((entry) => 'AND' in entry)
        ?.AND as Prisma.VehicleWhereInput[];
      expect(and).toHaveLength(5);
    });

    it('ignores duplicate words', () => {
      const where = VehicleQueryBuilder.buildWhere(tenantId, 'Golf golf GOLF');
      expect(where.OR?.some((entry) => 'AND' in entry)).toBe(false);
    });

    it('does not add the word branch for a single word', () => {
      const where = VehicleQueryBuilder.buildWhere(tenantId, 'Golf');
      expect(where.OR?.some((entry) => 'AND' in entry)).toBe(false);
    });
  });

  describe('computeOrderBy', () => {
    it('defaults to createdAt desc when no sortField or direction is provided', () => {
      expect(VehicleQueryBuilder.computeOrderBy()).toEqual([
        {
          createdAt: 'desc',
        },
        { id: 'asc' },
      ]);
    });

    it('uses the provided direction with default sortField', () => {
      expect(VehicleQueryBuilder.computeOrderBy(undefined, 'asc')).toEqual([
        {
          createdAt: 'asc',
        },
        { id: 'asc' },
      ]);
    });

    it('sorts by make', () => {
      expect(VehicleQueryBuilder.computeOrderBy('make', 'asc')).toEqual([
        {
          make: 'asc',
        },
        { id: 'asc' },
      ]);
      expect(VehicleQueryBuilder.computeOrderBy('make', 'desc')).toEqual([
        {
          make: 'desc',
        },
        { id: 'asc' },
      ]);
    });

    it('sorts by model', () => {
      expect(VehicleQueryBuilder.computeOrderBy('model', 'asc')).toEqual([
        {
          model: 'asc',
        },
        { id: 'asc' },
      ]);
    });

    it('sorts by year', () => {
      expect(VehicleQueryBuilder.computeOrderBy('year', 'desc')).toEqual([
        {
          year: 'desc',
        },
        { id: 'asc' },
      ]);
    });

    it('sorts by plate', () => {
      expect(VehicleQueryBuilder.computeOrderBy('plate', 'asc')).toEqual([
        {
          plate: 'asc',
        },
        { id: 'asc' },
      ]);
    });

    it('sorts by vin', () => {
      expect(VehicleQueryBuilder.computeOrderBy('vin', 'desc')).toEqual([
        {
          vin: 'desc',
        },
        { id: 'asc' },
      ]);
    });

    it('sorts by customer last name', () => {
      expect(VehicleQueryBuilder.computeOrderBy('customer', 'asc')).toEqual([
        {
          customer: { last_name: 'asc' },
        },
        { id: 'asc' },
      ]);
    });

    it('falls back to createdAt for unknown sortField', () => {
      expect(
        VehicleQueryBuilder.computeOrderBy('unknown_field', 'asc'),
      ).toEqual([
        {
          createdAt: 'asc',
        },
        { id: 'asc' },
      ]);
    });
  });

  describe('resolvePagination', () => {
    it('uses default values when page and pageSize are undefined', () => {
      const result = VehicleQueryBuilder.resolvePagination();
      expect(result).toEqual({
        page: 1,
        pageSize: 50,
        skip: 0,
        take: 50,
      });
    });

    it('handles custom valid page and pageSize', () => {
      const result = VehicleQueryBuilder.resolvePagination(3, 15);
      expect(result).toEqual({
        page: 3,
        pageSize: 15,
        skip: 30,
        take: 15,
      });
    });

    it('caps pageSize to 50 and pages by the capped size (AUT-807)', () => {
      expect(VehicleQueryBuilder.resolvePagination(1, 250)).toEqual({
        page: 1,
        pageSize: 50,
        skip: 0,
        take: 50,
      });
      expect(VehicleQueryBuilder.resolvePagination(3, 200)).toEqual({
        page: 3,
        pageSize: 50,
        skip: 100,
        take: 50,
      });
      expect(VehicleQueryBuilder.resolvePagination(1, 50).pageSize).toBe(50);
    });

    it('defaults invalid or non-positive page and pageSize', () => {
      const result = VehicleQueryBuilder.resolvePagination(0, -5);
      expect(result).toEqual({
        page: 1,
        pageSize: 50,
        skip: 0,
        take: 50,
      });
    });
  });
});
