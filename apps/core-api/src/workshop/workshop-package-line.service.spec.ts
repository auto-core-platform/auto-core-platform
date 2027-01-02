import { describe, expect, it, vi } from 'vitest';
import { pricedCatalogRows } from '../parts-pricing/parts-pricing.spec.support.js';
import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { LaborPackageItemType, Prisma } from '@prisma/client';
import { WorkshopPackageLineService } from './workshop-package-line.service.js';

const dec = (v: string | number) => new Prisma.Decimal(v);
const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const daysFromToday = (n: number) => {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + n);
  return new Date(`${d.toISOString().slice(0, 10)}T00:00:00.000Z`);
};

function version(over: Record<string, unknown> = {}) {
  return {
    id: 'ver-1',
    version: 1,
    valid_from: daysFromToday(-30),
    valid_to: null,
    fixed_price_net: null,
    fit_make: null,
    fit_model: null,
    fit_year_from: null,
    fit_year_to: null,
    items: [
      {
        type: LaborPackageItemType.LABOR,
        description: null,
        quantity: dec('1.5'),
        unit_price: null,
        sort_order: 0,
        labor_operation: {
          id: 'op-1',
          code: 'SVC-A',
          description: 'Service A labor',
          hourly_rate: dec(100),
          internal_cost: null,
          category_id: null,
        },
        catalog_item: null,
      },
      {
        type: LaborPackageItemType.PART,
        description: null,
        quantity: dec(4),
        unit_price: null,
        sort_order: 1,
        labor_operation: null,
        catalog_item: {
          id: 'cat-1',
          sku: 'OIL',
          name: 'Oil',
          retail_price: dec('12.50'),
          cost_price: null,
        },
      },
    ],
    ...over,
  };
}

function build(
  opts: {
    versions?: unknown[];
    role?: string;
    status?: string;
    freeStock?: number;
  } = {},
) {
  const created: Array<Record<string, unknown>> = [];
  const tx = {
    brand: { findMany: vi.fn().mockResolvedValue([]) },
    vehicleMakeAlias: { findMany: vi.fn().mockResolvedValue([]) },
    workshopOrder: { findFirst: vi.fn().mockResolvedValue(null) },
    catalogItem: {
      findMany: vi.fn((args?: { where?: { id?: { in?: string[] } } }) =>
        Promise.resolve(pricedCatalogRows(args?.where, '12.50')),
      ),
    },
    site: {
      findFirst: vi.fn().mockResolvedValue({ timezone: 'Europe/Vienna' }),
    },
    workshopTask: {
      findMany: vi.fn().mockResolvedValue([]),
      findFirst: vi.fn().mockResolvedValue({
        line_items_version: 3,
        workshop_order: {
          status: opts.status ?? 'IN_PROGRESS',
          purpose: 'CUSTOMER',
          vehicle: {
            make: 'Volkswagen',
            model: 'Golf',
            year: 2019,
            make_brand_id: 7,
          },
        },
      }),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    laborPackage: {
      findFirst: vi.fn().mockResolvedValue({
        id: 'pkg-1',
        name: 'Service A',
        make_brand_id: null,
        versions: opts.versions ?? [version()],
      }),
    },
    partsReservation: {
      findMany: vi.fn().mockResolvedValue([]),
      create: vi.fn(({ data }: { data: Record<string, unknown> }) =>
        Promise.resolve({ id: 'reservation-1', ...data }),
      ),
    },
    inventoryStock: {
      findMany: vi.fn().mockResolvedValue(
        opts.freeStock
          ? [
              {
                id: 'stock-1',
                location_id: 'bin-a',
                quantity_on_hand: dec(opts.freeStock),
                quantity_reserved: dec(0),
              },
            ]
          : [],
      ),
    },
    catalogItemDefaultLocation: { findMany: vi.fn().mockResolvedValue([]) },
    $queryRaw: vi.fn().mockResolvedValue([]),
    invoice: { findMany: vi.fn().mockResolvedValue([]) },
    workshopTaskLineItem: {
      findMany: vi.fn().mockResolvedValue([]),
      create: vi.fn(({ data }: { data: Record<string, unknown> }) => {
        const row = { id: `line-${created.length + 1}`, ...data };
        created.push(row);
        return Promise.resolve(row);
      }),
    },
  };
  const prisma = {
    $transaction: vi.fn((cb: (t: typeof tx) => unknown) => cb(tx)),
  };
  const tenantContext = {
    getTenantId: vi.fn().mockResolvedValue('tenant-1'),
    getAuthenticatedUser: vi
      .fn()
      .mockReturnValue({ userId: 'u', role: opts.role ?? 'OWNER' }),
  };
  const siteContext = { getSiteId: vi.fn().mockResolvedValue('site-1') };
  const atp = { reserveOnHand: vi.fn().mockResolvedValue(undefined) };
  const service = new WorkshopPackageLineService(
    prisma as never,
    tenantContext as never,
    siteContext as never,
    atp as never,
  );
  return { service, tx, created, atp };
}

const total = (rows: Array<Record<string, unknown>>) =>
  rows
    .reduce(
      (sum, r) =>
        sum.add(dec(String(r.quantity)).mul(dec(String(r.unit_price)))),
      dec(0),
    )
    .toFixed(2);

describe('WorkshopPackageLineService', () => {
  it('inserts list-priced lines tagged with the version and bumps the line version', async () => {
    const { service, tx, created } = build();

    const result = await service.addPackage('order-1', 'task-1', 'pkg-1');

    expect(result.lines.map((l) => l.itemNo)).toEqual(['SVC-A', 'OIL']);
    expect(total(created)).toBe('200.00');
    expect(created.every((r) => r.package_version_id === 'ver-1')).toBe(true);
    expect(new Set(created.map((r) => r.package_group_id)).size).toBe(1);
    expect(result.lineItemsVersion).toBe(4);
    expect(tx.workshopTask.updateMany).toHaveBeenCalledTimes(1);
  });

  it('adds a "VW" package to the order of a Volkswagen', async () => {
    const { service, tx, created } = build({
      versions: [{ ...version(), fit_make: 'VW' }],
    });
    tx.brand.findMany.mockResolvedValue([
      { id: 1, name: 'Volkswagen', normalized_name: 'VOLKSWAGEN' },
    ]);
    tx.vehicleMakeAlias.findMany.mockResolvedValue([
      { alias_normalized: 'VW', brand_id: 1 },
    ]);

    await service.addPackage('order-1', 'task-1', 'pkg-1');

    expect(created).toHaveLength(2);
  });

  it('answers 422 ESTIMATE_TOTAL_TOO_LARGE and adds no line when the order is already near the cap (AUT-2495)', async () => {
    const { service, tx, created } = build();
    tx.workshopTaskLineItem.findMany.mockResolvedValue([
      {
        quantity: dec(1),
        unit_price: dec('9999999.00'),
        gross_unit_price: null,
      },
    ]);

    await expect(
      service.addPackage('order-1', 'task-1', 'pkg-1'),
    ).rejects.toMatchObject({ response: { code: 'ESTIMATE_TOTAL_TOO_LARGE' } });
    expect(created).toHaveLength(0);
  });

  it('reserves the package part line from free stock at the site (AUT-2038)', async () => {
    const { service, tx, atp } = build({ freeStock: 10 });

    await service.addPackage('order-1', 'task-1', 'pkg-1');

    expect(atp.reserveOnHand).toHaveBeenCalledTimes(1);
    expect(atp.reserveOnHand).toHaveBeenCalledWith(
      { stockId: 'stock-1', quantity: dec(4), siteId: 'site-1' },
      tx,
    );
    expect(tx.partsReservation.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        tenant_id: 'tenant-1',
        kind: 'ON_HAND',
        status: 'OPEN',
        quantity: dec(4),
        location_id: 'bin-a',
      }),
    });
    expect(tx.inventoryStock.findMany.mock.calls[0][0].where).toMatchObject({
      tenant_id: 'tenant-1',
      site_id: 'site-1',
    });
  });

  it('reserves only the free stock for a package part line when stock is short', async () => {
    const { service, tx, atp } = build({ freeStock: 3 });

    await service.addPackage('order-1', 'task-1', 'pkg-1');

    expect(atp.reserveOnHand).toHaveBeenCalledWith(
      expect.objectContaining({ quantity: dec('3') }),
      tx,
    );
    expect(tx.partsReservation.create).toHaveBeenCalledTimes(1);
  });

  it('prices the lines at the fixed package price', async () => {
    const { service, created } = build({
      versions: [version({ fixed_price_net: dec('149.00') })],
    });

    await service.addPackage('order-1', 'task-1', 'pkg-1');

    expect(total(created)).toBe('149.00');
  });

  it('uses the version valid today, not an expired or future one', async () => {
    const { service, created } = build({
      versions: [
        version({
          id: 'old',
          version: 1,
          valid_from: day('2020-01-01'),
          valid_to: daysFromToday(-1),
          fixed_price_net: dec('10.00'),
        }),
        version({
          id: 'current',
          version: 2,
          valid_from: daysFromToday(0),
          valid_to: null,
          fixed_price_net: dec('99.00'),
        }),
        version({
          id: 'future',
          version: 3,
          valid_from: daysFromToday(30),
          valid_to: null,
          fixed_price_net: dec('1.00'),
        }),
      ],
    });

    const result = await service.addPackage('order-1', 'task-1', 'pkg-1');

    expect(result.packageVersionId).toBe('current');
    expect(total(created)).toBe('99.00');
  });

  it('rejects when no version is valid for the vehicle', async () => {
    const { service, created } = build({
      versions: [version({ fit_make: 'BMW' })],
    });

    await expect(
      service.addPackage('order-1', 'task-1', 'pkg-1'),
    ).rejects.toBeInstanceOf(UnprocessableEntityException);
    expect(created).toHaveLength(0);
  });

  it('throws NotFound for an unknown package or task', async () => {
    const a = build();
    a.tx.laborPackage.findFirst.mockResolvedValue(null);
    await expect(a.service.addPackage('o', 't', 'p')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    const b = build();
    b.tx.workshopTask.findFirst.mockResolvedValue(null);
    await expect(b.service.addPackage('o', 't', 'p')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('refuses an invoiced order and a role without task write access', async () => {
    await expect(
      build({ status: 'INVOICED' }).service.addPackage('o', 't', 'p'),
    ).rejects.toMatchObject({
      status: 409,
      response: { code: 'WORKSHOP_ORDER_ALREADY_INVOICED' },
    });
    await expect(
      build({ role: 'TECH' }).service.addPackage('o', 't', 'p'),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
});
