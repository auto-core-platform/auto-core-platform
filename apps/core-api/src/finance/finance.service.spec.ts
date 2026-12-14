import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { InvoiceTaxMode, Prisma } from '@prisma/client';
import { FinanceService } from './finance.service.js';
import type { TenantContextService } from '../common/services/tenant-context.service.js';
import type { SiteContextService } from '../site/site-context.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';

const SITE_ID = '00000000-0000-4000-8000-0000000000a1';
const TENANT_ID = '00000000-0000-4000-8000-0000000000b2';

function createService(options?: {
  role?: string;
  authorizedSites?: string[];
  timezone?: string;
}) {
  const prisma = {
    site: {
      findFirst: jest.fn().mockResolvedValue({
        id: SITE_ID,
        timezone: options?.timezone ?? 'Europe/Vienna',
      }),
    },
    invoice: {
      findMany: jest.fn().mockResolvedValue([]),
    },
    creditNote: {
      findMany: jest.fn().mockResolvedValue([]),
    },
  };
  const tenantContext = {
    getTenantId: jest.fn().mockResolvedValue(TENANT_ID),
    getAuthenticatedUser: jest.fn().mockReturnValue({
      role: options?.role ?? 'ADMIN',
    }),
  } as unknown as TenantContextService;
  const siteContext = {
    getSiteId: jest.fn().mockResolvedValue(SITE_ID),
    listAuthorizedSiteIds: jest
      .fn()
      .mockResolvedValue(options?.authorizedSites ?? [SITE_ID]),
  } as unknown as SiteContextService;
  const service = new FinanceService(
    prisma as unknown as PrismaService,
    tenantContext,
    siteContext,
  );
  return { service, prisma, tenantContext, siteContext };
}

describe('FinanceService.getRevenueReport', () => {
  it('rejects callers outside OWNER, ADMIN, and SALES', async () => {
    const { service } = createService({ role: 'TECH' });
    await expect(
      service.getRevenueReport({ from: '2026-01-01', to: '2026-01-31' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('rejects ranges longer than 366 days', async () => {
    const { service } = createService();
    await expect(
      service.getRevenueReport({ from: '2025-01-01', to: '2026-01-02' }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects unauthorized sites as not found', async () => {
    const { service } = createService({ authorizedSites: [] });
    await expect(
      service.getRevenueReport({
        from: '2026-01-01',
        to: '2026-01-31',
        site_id: SITE_ID,
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('loads invoices with site-local midnight bounds', async () => {
    const { service, prisma } = createService({ timezone: 'Europe/Vienna' });
    await service.getRevenueReport({
      from: '2026-03-01',
      to: '2026-03-02',
      site_id: SITE_ID,
    });

    const invoiceCall = prisma.invoice.findMany.mock.calls[0][0];
    expect(invoiceCall.where.site_id).toBe(SITE_ID);
    expect(invoiceCall.where.date.gte).toBeInstanceOf(Date);
    expect(invoiceCall.where.date.lt).toBeInstanceOf(Date);
    expect(
      invoiceCall.where.date.lt.getTime() -
        invoiceCall.where.date.gte.getTime(),
    ).toBeGreaterThan(0);
  });

  it('includes compare_previous when requested', async () => {
    const { service, prisma } = createService();
    prisma.invoice.findMany.mockResolvedValueOnce([
      {
        id: 'inv-1',
        tax_mode: InvoiceTaxMode.STANDARD,
        workshop_order_id: 'wo-1',
        vehicle_sale_id: null,
        total_net: new Prisma.Decimal('10.00'),
        total_tax: new Prisma.Decimal('2.00'),
        total_gross: new Prisma.Decimal('12.00'),
        items: [
          {
            id: 'line-1',
            revenue_group_name: 'Parts',
            quantity: new Prisma.Decimal('1'),
            unit_price: new Prisma.Decimal('10.00'),
            line_total: new Prisma.Decimal('10.00'),
            tax_rate: new Prisma.Decimal('20'),
          },
        ],
      },
    ]);

    const report = await service.getRevenueReport({
      from: '2026-04-10',
      to: '2026-04-11',
      site_id: SITE_ID,
      compare_previous: true,
    });

    expect(prisma.invoice.findMany).toHaveBeenCalledTimes(2);
    expect(report.previous?.period).toEqual({
      from: '2026-04-08',
      to: '2026-04-09',
      timezone: 'Europe/Vienna',
    });
  });
});

describe('FinanceService.createRevenueGroup (AUT-2168)', () => {
  function setup() {
    const tx = {
      revenueGroup: {
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        create: jest.fn().mockResolvedValue({
          id: 6,
          _count: { catalog_items: 0, marginRules: 0 },
        }),
      },
    };
    const { service, prisma } = createService();
    (prisma as unknown as Record<string, unknown>).revenueGroup = {
      findFirst: jest.fn().mockResolvedValue(null),
      findMany: jest.fn().mockResolvedValue([]),
    };
    (prisma as unknown as Record<string, unknown>).legalEntity = {
      findMany: jest.fn().mockResolvedValue([{ country_iso: 'AT' }]),
    };
    (prisma as unknown as Record<string, unknown>).$transaction = jest.fn(
      async (fn: (c: typeof tx) => Promise<unknown>) => fn(tx),
    );
    return { service, tx };
  }
  const dto = { name: 'Teile 20', tax_rate: 20, account_number: '4010' };

  it('clears the previous default in the same transaction when setting a new one', async () => {
    const { service, tx } = setup();
    await service.createRevenueGroup({ ...dto, is_default: true });
    expect(tx.revenueGroup.updateMany).toHaveBeenCalledWith({
      where: { tenant_id: TENANT_ID, is_default: true },
      data: { is_default: false },
    });
    expect(tx.revenueGroup.create).toHaveBeenCalledTimes(1);
  });

  it('leaves existing defaults untouched for a non-default group', async () => {
    const { service, tx } = setup();
    await service.createRevenueGroup(dto);
    expect(tx.revenueGroup.updateMany).not.toHaveBeenCalled();
  });
});

describe('FinanceService.createRevenueGroup (AUT-2167)', () => {
  const dto = { name: 'Werkstatt', tax_rate: 20, account_number: '4000' };

  function build(
    group: Record<string, jest.Mock>,
    countries: Array<'AT' | 'DE'> = ['AT'],
  ) {
    const revenueGroup = {
      findMany: jest.fn().mockResolvedValue([]),
      ...group,
    };
    const prisma = {
      revenueGroup,
      legalEntity: {
        findMany: jest
          .fn()
          .mockResolvedValue(countries.map((country_iso) => ({ country_iso }))),
      },
      $transaction: (fn: (tx: unknown) => Promise<unknown>) =>
        fn({ revenueGroup }),
    } as unknown as PrismaService;
    const tenantContext = {
      getTenantId: jest.fn().mockResolvedValue(TENANT_ID),
    } as unknown as TenantContextService;
    return new FinanceService(
      prisma,
      tenantContext,
      {} as unknown as SiteContextService,
    );
  }

  it('creates the group when the name is free in the tenant', async () => {
    const create = jest.fn().mockResolvedValue({
      id: 1,
      _count: { catalog_items: 0, marginRules: 0 },
    });
    const findFirst = jest.fn().mockResolvedValue(null);
    await build({ findFirst, create }).createRevenueGroup(dto);
    expect(findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { tenant_id: TENANT_ID, name: 'Werkstatt' },
      }),
    );
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('rejects a duplicate name with 409 REVENUE_GROUP_NAME_TAKEN', async () => {
    const create = jest.fn();
    const findFirst = jest.fn().mockResolvedValue({ id: 7 });
    await expect(
      build({ findFirst, create }).createRevenueGroup(dto),
    ).rejects.toMatchObject({
      status: 409,
      response: { code: 'REVENUE_GROUP_NAME_TAKEN' },
    });
    expect(create).not.toHaveBeenCalled();
  });

  it('maps a racing P2002 to REVENUE_GROUP_NAME_TAKEN', async () => {
    const findFirst = jest.fn().mockResolvedValue(null);
    const create = jest.fn().mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('dup', {
        code: 'P2002',
        clientVersion: 'test',
      }),
    );
    await expect(
      build({ findFirst, create }).createRevenueGroup(dto),
    ).rejects.toMatchObject({ response: { code: 'REVENUE_GROUP_NAME_TAKEN' } });
  });
});

describe('FinanceService.createRevenueGroup tax rate and account (AUT-2277)', () => {
  const dto = { name: 'Teile', tax_rate: 20, account_number: '4110' };
  const created = {
    id: 9,
    account_number: '4110',
    tax_rate: new Prisma.Decimal(20),
    _count: { catalog_items: 0, marginRules: 0 },
  };
  function build(countries: Array<'AT' | 'DE'>, others: unknown[] = []) {
    const create = jest.fn().mockResolvedValue(created);
    const findMany = jest.fn().mockResolvedValue(others);
    const findFirst = jest.fn().mockResolvedValue(null);
    const prisma = {
      revenueGroup: { findFirst, findMany, create },
      legalEntity: {
        findMany: jest
          .fn()
          .mockResolvedValue(countries.map((country_iso) => ({ country_iso }))),
      },
      $transaction: (fn: (tx: unknown) => Promise<unknown>) =>
        fn({ revenueGroup: { create } }),
    } as unknown as PrismaService;
    const tenantContext = {
      getTenantId: jest.fn().mockResolvedValue(TENANT_ID),
    } as unknown as TenantContextService;
    const service = new FinanceService(
      prisma,
      tenantContext,
      {} as unknown as SiteContextService,
    );
    return { service, create, findMany };
  }

  it.each([7.5, 19, 5])(
    'rejects %s % for an AT-only tenant with REVENUE_GROUP_TAX_RATE_INVALID',
    async (rate) => {
      const { service, create } = build(['AT']);
      await expect(
        service.createRevenueGroup({ ...dto, tax_rate: rate }),
      ).rejects.toMatchObject({
        status: 400,
        response: {
          code: 'REVENUE_GROUP_TAX_RATE_INVALID',
          field_issues: [
            { field: 'tax_rate', code: 'REVENUE_GROUP_TAX_RATE_INVALID' },
          ],
        },
      });
      expect(create).not.toHaveBeenCalled();
    },
  );

  it.each([0, 10, 13, 20])('accepts %s % for AT', async (rate) => {
    const { service } = build(['AT']);
    await expect(
      service.createRevenueGroup({ ...dto, tax_rate: rate }),
    ).resolves.toMatchObject({ warnings: [] });
  });

  it('accepts 19 % when the tenant has legal entities in AT and DE', async () => {
    const { service, create } = build(['AT', 'DE']);
    await service.createRevenueGroup({ ...dto, tax_rate: 19 });
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('rejects 20 % for a DE-only tenant', async () => {
    const { service } = build(['DE']);
    await expect(service.createRevenueGroup(dto)).rejects.toMatchObject({
      response: { code: 'REVENUE_GROUP_TAX_RATE_INVALID' },
    });
  });

  it.each([
    [['AT'], [0, 10, 13, 20]],
    [['DE'], [0, 7, 19]],
    [['AT', 'DE'], [0, 7, 10, 13, 19, 20]],
  ] as const)('lists the allowed rates for %j', async (countries, rates) => {
    const { service } = build([...countries]);
    await expect(service.getAllowedRevenueGroupTaxRates()).resolves.toEqual({
      allowed_tax_rates: rates,
    });
  });

  it('warns, but still creates, when the account is used with another rate', async () => {
    const { service, findMany } = build(['AT'], [{ name: 'Teile 10' }]);
    const result = await service.createRevenueGroup(dto);
    expect(result.warnings).toEqual([
      {
        code: 'REVENUE_GROUP_ACCOUNT_SHARED_TAX_RATE',
        field: 'account_number',
        group_names: ['Teile 10'],
      },
    ]);
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenant_id: TENANT_ID,
          account_number: '4110',
        }),
      }),
    );
  });
});

describe('FinanceService.getRevenueAnalytics', () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  it('scopes invoices to the active authorized site', async () => {
    const { service, prisma } = createService({
      authorizedSites: [SITE_ID],
    });
    await service.getRevenueAnalytics();
    const where = (
      prisma.invoice.findMany.mock.calls[0] as [
        { where: { tenant_id: string; site_id: string } },
      ]
    )[0].where;
    expect(where.tenant_id).toBe(TENANT_ID);
    expect(where.site_id).toBe(SITE_ID);
  });

  it.each([
    ['not authorized', { authorizedSites: ['other-site'] }, false],
    ['inactive', {}, true],
  ])(
    'returns 404 and loads nothing when the active site is %s',
    async (_label, options, siteMissing) => {
      const { service, prisma } = createService(options);
      if (siteMissing) prisma.site.findFirst.mockResolvedValue(null);
      await expect(service.getRevenueAnalytics()).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect(prisma.invoice.findMany).not.toHaveBeenCalled();
      if (siteMissing) {
        expect(prisma.site.findFirst).toHaveBeenCalledWith(
          expect.objectContaining({
            where: expect.objectContaining({
              is_active: true,
              tenant_id: TENANT_ID,
            }) as unknown,
          }),
        );
      }
    },
  );

  it('derives the month in the site time zone (Vienna already in December)', async () => {
    jest.useFakeTimers({ now: new Date('2026-11-30T23:30:00Z') });
    const { service, prisma } = createService({ timezone: 'Europe/Vienna' });
    const result = await service.getRevenueAnalytics();
    expect(result.period).toBe('2026-12');
    const where = (
      prisma.invoice.findMany.mock.calls[0] as [
        { where: { date: { gte: Date; lt: Date } } },
      ]
    )[0].where;
    expect(where.date.gte.toISOString()).toBe('2026-11-30T23:00:00.000Z');
    expect(where.date.lt.toISOString()).toBe('2026-12-31T23:00:00.000Z');
  });

  it('keeps the response shape', async () => {
    jest.useFakeTimers({ now: new Date('2026-06-15T10:00:00Z') });
    const { service } = createService();
    await expect(service.getRevenueAnalytics()).resolves.toEqual({
      data: [],
      total: 0,
      period: '2026-06',
    });
  });
});
