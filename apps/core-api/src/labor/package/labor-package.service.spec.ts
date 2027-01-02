import { describe, expect, it, vi, type Mock } from 'vitest';
import {
  BadRequestException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { LaborPackageVersionInputDto } from '../dto/labor-package.dto.js';
import { LaborPackageService } from './labor-package.service.js';

const OP = '11111111-1111-4111-8111-111111111111';

function versionInput(
  over: Partial<LaborPackageVersionInputDto> = {},
): LaborPackageVersionInputDto {
  return {
    validFrom: '2026-01-01',
    validTo: null,
    fixedPriceNet: 149,
    items: [{ type: 'LABOR', laborOperationId: OP, quantity: 1.5 }],
    ...over,
  };
}

function build() {
  const tx = {
    brand: { findFirst: vi.fn().mockResolvedValue({ id: 1 }) },
    laborOperation: {
      count: vi.fn().mockResolvedValue(1),
      findMany: vi.fn().mockResolvedValue([]),
    },
    catalogItem: {
      count: vi.fn().mockResolvedValue(1),
      findMany: vi.fn().mockResolvedValue([]),
    },
    laborPackage: {
      create: vi.fn().mockResolvedValue({ id: 'pkg-1' }),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    laborPackageVersion: {
      create: vi.fn().mockResolvedValue({ id: 'ver-1' }),
      findFirst: vi.fn().mockResolvedValue({ id: 'ver-1' }),
      findMany: vi.fn().mockResolvedValue([]),
      aggregate: vi.fn().mockResolvedValue({ _max: { version: 2 } }),
      update: vi.fn(),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    laborPackageItem: {
      createMany: vi.fn(),
      deleteMany: vi.fn(),
    },
  };
  const record = {
    id: 'pkg-1',
    code: 'SVC-A',
    name: 'Service A',
    make_brand_id: null,
    makeBrand: null,
    description: null,
    is_active: true,
    versions: [],
  };
  const prisma = {
    $transaction: vi.fn((cb: (t: typeof tx) => unknown) => cb(tx)),
    laborPackage: {
      findFirst: vi.fn().mockResolvedValue(record),
      findMany: vi.fn().mockResolvedValue([]),
      updateMany: vi.fn(),
    },
    vehicle: { findFirst: vi.fn() },
    site: {
      findFirst: vi.fn().mockResolvedValue({ timezone: 'Europe/Vienna' }),
    },
    brand: {
      findFirst: vi.fn(),
      findMany: vi.fn().mockResolvedValue([]),
    },
    vehicleMakeAlias: { findMany: vi.fn().mockResolvedValue([]) },
  };
  const tenantContext = {
    getTenantId: vi.fn().mockResolvedValue('tenant-1'),
  };
  const service = new LaborPackageService(
    prisma as never,
    tenantContext as never,
    { getSiteId: vi.fn().mockResolvedValue('site-1') } as never,
  );
  return { service, tx, prisma };
}

describe('LaborPackageService', () => {
  it('creates a package with version 1 and its items inside the tenant', async () => {
    const { service, tx } = build();

    const result = await service.create({
      code: ' SVC-A ',
      name: 'Service A',
      version: versionInput(),
    });

    expect(result.code).toBe('SVC-A');
    expect(tx.laborPackage.create.mock.calls[0][0].data).toMatchObject({
      tenant_id: 'tenant-1',
      code: 'SVC-A',
    });
    expect(tx.laborPackageVersion.create.mock.calls[0][0].data).toMatchObject({
      tenant_id: 'tenant-1',
      version: 1,
    });
    expect(
      tx.laborPackageItem.createMany.mock.calls[0][0].data[0],
    ).toMatchObject({
      tenant_id: 'tenant-1',
      labor_operation_id: OP,
      sort_order: 0,
    });
  });

  it('resolves operation codes and part SKUs inside the tenant', async () => {
    const { service, tx } = build();
    tx.laborOperation.findMany.mockResolvedValue([{ id: OP, code: 'SVC-A' }]);
    tx.catalogItem.findMany.mockResolvedValue([{ id: 'cat-1', sku: 'OIL' }]);

    await service.create({
      code: 'X',
      name: 'X',
      version: versionInput({
        items: [
          { type: 'LABOR', laborOperationCode: 'SVC-A', quantity: 1 },
          { type: 'PART', catalogItemSku: 'OIL', quantity: 4 },
        ],
      }),
    });

    expect(tx.laborOperation.findMany.mock.calls[0][0].where).toMatchObject({
      tenant_id: 'tenant-1',
    });
    expect(tx.laborPackageItem.createMany.mock.calls[0][0].data).toMatchObject([
      { labor_operation_id: OP },
      { catalog_item_id: 'cat-1' },
    ]);
  });

  it('resolves codes and SKUs regardless of letter case', async () => {
    const { service, tx } = build();
    tx.laborOperation.findMany.mockResolvedValue([{ id: OP, code: 'BRK-003' }]);
    tx.catalogItem.findMany.mockResolvedValue([
      { id: 'cat-1', sku: 'OIL-5W30' },
    ]);

    await service.create({
      code: 'X',
      name: 'X',
      version: versionInput({
        items: [
          { type: 'LABOR', laborOperationCode: 'brk-003', quantity: 1 },
          { type: 'PART', catalogItemSku: 'oil-5w30', quantity: 1 },
        ],
      }),
    });

    expect(tx.laborOperation.findMany.mock.calls[0][0].where.OR).toEqual([
      { code: { equals: 'brk-003', mode: 'insensitive' } },
    ]);
    expect(tx.laborPackageItem.createMany.mock.calls[0][0].data).toMatchObject([
      { labor_operation_id: OP },
      { catalog_item_id: 'cat-1' },
    ]);
  });

  it.each([
    [
      'LABOR_PACKAGE_OPERATION_NOT_FOUND',
      [{ type: 'LABOR', laborOperationCode: ' Bremsscheibe ', quantity: 1 }],
      '1',
      'Bremsscheibe',
    ],
    [
      'LABOR_PACKAGE_PART_NOT_FOUND',
      [
        { type: 'TEXT', description: 'Hinweis', quantity: 0 },
        { type: 'PART', catalogItemSku: 'NOPE', quantity: 1 },
      ],
      '2',
      'NOPE',
    ],
  ] as const)(
    'names the position and code of an unknown reference (%s)',
    async (code, items, position, reference) => {
      const { service } = build();
      await expect(
        service.create({
          code: 'X',
          name: 'X',
          version: versionInput({ items: [...items] }),
        }),
      ).rejects.toMatchObject({ response: { code, position, reference } });
    },
  );

  it('scopes reads to the tenant and 404s on a foreign package', async () => {
    const { service, prisma } = build();
    prisma.laborPackage.findFirst.mockResolvedValue(null);

    await expect(service.get('other-tenant-pkg')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(prisma.laborPackage.findFirst.mock.calls[0][0].where).toEqual({
      id: 'other-tenant-pkg',
      tenant_id: 'tenant-1',
    });
  });

  it('maps a duplicate code to LABOR_PACKAGE_CODE_TAKEN', async () => {
    const { service, prisma } = build();
    (prisma.$transaction as Mock).mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('dup', {
        code: 'P2002',
        clientVersion: 'x',
      }),
    );

    await expect(
      service.create({
        code: 'SVC-A',
        name: 'Service A',
        version: versionInput(),
      }),
    ).rejects.toMatchObject({ response: { code: 'LABOR_PACKAGE_CODE_TAKEN' } });
  });

  it('rejects an operation or part of another tenant', async () => {
    const { service, tx } = build();
    tx.laborOperation.count.mockResolvedValue(0);

    await expect(
      service.create({ code: 'X', name: 'X', version: versionInput() }),
    ).rejects.toBeInstanceOf(UnprocessableEntityException);
  });

  it('numbers new versions and rejects overlapping validity windows', async () => {
    const { service, tx } = build();
    tx.laborPackageVersion.findMany.mockResolvedValue([
      {
        valid_from: new Date('2026-01-01T00:00:00Z'),
        valid_to: new Date('2026-06-30T00:00:00Z'),
      },
    ]);

    await expect(
      service.addVersion('pkg-1', versionInput({ validFrom: '2026-06-30' })),
    ).rejects.toMatchObject({
      response: { code: 'LABOR_PACKAGE_VERSION_OVERLAP' },
    });
    await expect(
      service.addVersion('pkg-1', versionInput({ validFrom: '2026-07-01' })),
    ).resolves.toBeDefined();
    expect(tx.laborPackageVersion.create.mock.calls[0][0].data.version).toBe(3);
  });

  it('replaces the items of a version and excludes it from the overlap check', async () => {
    const { service, tx } = build();

    await service.updateVersion('pkg-1', 'ver-1', versionInput());

    expect(tx.laborPackageVersion.findMany.mock.calls[0][0].where.id).toEqual({
      not: 'ver-1',
    });
    expect(tx.laborPackageItem.deleteMany).toHaveBeenCalledTimes(1);
    expect(tx.laborPackageItem.createMany).toHaveBeenCalledTimes(1);
  });

  it('validates fitment and item rules', async () => {
    const { service } = build();
    const create = (version: LaborPackageVersionInputDto) =>
      service.create({ code: 'X', name: 'X', version });

    await expect(
      create(versionInput({ fitModel: 'Golf' })),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      create(versionInput({ fitYearFrom: 2020, fitYearTo: 2019 })),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      create(versionInput({ validTo: '2025-12-31' })),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      create(
        versionInput({
          items: [{ type: 'TEXT', description: 'Note', quantity: 0 }],
        }),
      ),
    ).rejects.toBeInstanceOf(UnprocessableEntityException);
    await expect(
      create(versionInput({ items: [{ type: 'LABOR', quantity: 1 }] })),
    ).rejects.toBeInstanceOf(UnprocessableEntityException);
    await expect(
      create(
        versionInput({
          items: [{ type: 'PART', catalogItemId: 'c', quantity: 0 }],
        }),
      ),
    ).rejects.toBeInstanceOf(UnprocessableEntityException);
  });

  it('filters brand and validity in the query and by fitment in memory', async () => {
    const { service, prisma } = build();
    prisma.vehicle.findFirst.mockResolvedValue({
      make: 'Volkswagen',
      model: 'Golf',
      year: 2019,
      make_brand_id: 7,
    });
    const open = {
      id: 'v',
      version: 1,
      valid_from: new Date('2020-01-01T00:00:00Z'),
      valid_to: null,
      fixed_price_net: new Prisma.Decimal('149.00'),
      fit_make: null,
      fit_model: null,
      fit_year_from: null,
      fit_year_to: null,
    };
    prisma.laborPackage.findMany.mockResolvedValue([
      { id: 'a', code: 'A', name: 'A', make_brand_id: 7, versions: [open] },
      {
        id: 'c',
        code: 'C',
        name: 'C',
        make_brand_id: null,
        versions: [{ ...open, fit_make: 'BMW' }],
      },
    ]);

    const result = await service.applicable('veh-1');

    const where = prisma.laborPackage.findMany.mock.calls[0][0].where;
    expect(where.OR).toEqual([{ make_brand_id: null }, { make_brand_id: 7 }]);
    expect(where.versions.some.valid_from.lte).toBeInstanceOf(Date);
    expect(result.hasMore).toBe(false);
    expect(result.items).toEqual([
      {
        package_id: 'a',
        code: 'A',
        name: 'A',
        version_id: 'v',
        version: 1,
        fixed_price_net: '149.00',
      },
    ]);
  });

  it('offers a "VW" package for a vehicle stored as Volkswagen', async () => {
    const { service, prisma } = build();
    prisma.brand.findMany.mockResolvedValue([
      { id: 1, name: 'Volkswagen', normalized_name: 'VOLKSWAGEN' },
    ]);
    prisma.vehicleMakeAlias.findMany.mockResolvedValue([
      { alias_normalized: 'VW', brand_id: 1 },
    ]);
    prisma.vehicle.findFirst.mockResolvedValue({
      make: 'Volkswagen',
      model: 'Golf',
      year: 2019,
      make_brand_id: 1,
    });
    const [row] = fittingRows(['A']);
    prisma.laborPackage.findMany.mockResolvedValue([
      { ...row, versions: [{ ...row.versions[0], fit_make: 'VW' }] },
    ]);

    const result = await service.applicable('veh-1');

    expect(result.items.map((item) => item.code)).toEqual(['A']);
  });

  const fittingRows = (codes: string[]) =>
    codes.map((code) => ({
      id: code,
      code,
      name: code,
      versions: [
        {
          id: `v-${code}`,
          version: 1,
          valid_from: new Date('2020-01-01T00:00:00Z'),
          valid_to: null,
          fixed_price_net: null,
          fit_make: null,
          fit_model: null,
          fit_year_from: null,
          fit_year_to: null,
        },
      ],
    }));
  const applicableService = (codes: string[]) => {
    const built = build();
    built.prisma.vehicle.findFirst.mockResolvedValue({
      make: 'Skoda',
      model: 'Octavia',
      year: 2019,
      make_brand_id: null,
    });
    built.prisma.laborPackage.findMany.mockResolvedValue(fittingRows(codes));
    return built;
  };

  it('pages the fitting packages with offset and hasMore', async () => {
    const codes = Array.from({ length: 101 }, (_, i) => `P${1000 + i}`);
    const { service, prisma } = applicableService(codes);

    const first = await service.applicable('veh-1');
    const second = await service.applicable('veh-1', undefined, 100);

    expect(prisma.laborPackage.findMany.mock.calls[0][0].take).toBeUndefined();
    expect([first.items.length, first.hasMore]).toEqual([100, true]);
    expect(second.items.map((i) => i.code)).toEqual(['P1100']);
    expect(second.hasMore).toBe(false);
  });

  it('requires every search word and puts the exact code first', async () => {
    const { service, prisma } = applicableService(['AB-1', 'b-2']);

    const result = await service.applicable('veh-1', ' B-2 ');
    await service.applicable('veh-1', 'oil  filter');

    expect(result.items.map((i) => i.code)).toEqual(['b-2', 'AB-1']);
    expect(prisma.laborPackage.findMany.mock.calls[1][0].where.AND).toEqual(
      ['oil', 'filter'].map((word) => ({
        OR: [
          { code: { contains: word, mode: 'insensitive' } },
          { name: { contains: word, mode: 'insensitive' } },
        ],
      })),
    );
  });

  it('404s for an unknown vehicle', async () => {
    const { service, prisma } = build();
    prisma.vehicle.findFirst.mockResolvedValue(null);
    await expect(service.applicable('nope')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});
