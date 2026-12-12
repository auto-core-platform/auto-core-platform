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

describe('FinanceService.updateSettings', () => {
  it('locks finance_settings before invoice_sequences and conditionally advances current', async () => {
    const callOrder: string[] = [];
    const tx = {
      $queryRaw: jest.fn(() => {
        callOrder.push('lockFinanceSettings');
        return Promise.resolve([{ id: 'fs-1' }]);
      }),
      site: {
        findFirst: jest.fn().mockResolvedValue({ timezone: 'Europe/Vienna' }),
      },
      invoiceSequence: {
        findFirst: jest.fn(() => {
          callOrder.push('findSequence');
          return Promise.resolve({ current: 5 });
        }),
        updateMany: jest.fn(() => {
          callOrder.push('updateSequence');
          return Promise.resolve({ count: 1 });
        }),
        create: jest.fn(),
      },
      financeSettings: {
        findFirst: jest
          .fn()
          .mockResolvedValue({ invoice_prefix: 'RE-{YYYY}-' }),
        update: jest.fn().mockResolvedValue({
          id: 'fs-1',
          next_invoice_number: 4513,
        }),
      },
    };
    const prisma = {
      $transaction: jest.fn(
        async (fn: (client: typeof tx) => Promise<unknown>) => fn(tx),
      ),
    } as unknown as PrismaService;
    const tenantContext = {
      getTenantId: jest.fn().mockResolvedValue(TENANT_ID),
      getAuthenticatedUser: jest.fn().mockReturnValue({ role: 'OWNER' }),
    } as unknown as TenantContextService;
    const siteContext = {
      tryGetSite: jest.fn().mockResolvedValue({ id: SITE_ID }),
    } as unknown as SiteContextService;

    const service = new FinanceService(prisma, tenantContext, siteContext);
    const result = await service.updateSettings({ next_invoice_number: 4513 });

    expect(result.next_invoice_number).toBe(4513);
    expect(callOrder).toEqual([
      'lockFinanceSettings',
      'findSequence',
      'updateSequence',
    ]);
    expect(tx.invoiceSequence.updateMany).toHaveBeenCalledWith({
      where: expect.objectContaining({
        tenant_id: TENANT_ID,
        current: { lt: 4513 },
      }),
      data: { current: 4512 },
    });
    expect(tx.invoiceSequence.create).not.toHaveBeenCalled();
  });

  it('throws 409 ConflictException and leaves DB unchanged when next_invoice_number <= highest issued', async () => {
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ id: 'fs-1' }]),
      site: {
        findFirst: jest.fn().mockResolvedValue({ timezone: 'Europe/Vienna' }),
      },
      invoiceSequence: {
        findFirst: jest.fn().mockResolvedValue({ current: 5 }),
        updateMany: jest.fn(),
        create: jest.fn(),
      },
      financeSettings: {
        findFirst: jest
          .fn()
          .mockResolvedValue({ invoice_prefix: 'RE-{YYYY}-' }),
        update: jest.fn(),
      },
    };
    const prisma = {
      $transaction: jest.fn(
        async (fn: (client: typeof tx) => Promise<unknown>) => fn(tx),
      ),
    } as unknown as PrismaService;
    const tenantContext = {
      getTenantId: jest.fn().mockResolvedValue(TENANT_ID),
      getAuthenticatedUser: jest.fn().mockReturnValue({ role: 'OWNER' }),
    } as unknown as TenantContextService;
    const siteContext = {
      tryGetSite: jest.fn().mockResolvedValue({ id: SITE_ID }),
    } as unknown as SiteContextService;

    const service = new FinanceService(prisma, tenantContext, siteContext);
    await expect(
      service.updateSettings({ next_invoice_number: 5 }),
    ).rejects.toMatchObject({
      response: { code: 'INVOICE_NEXT_NUMBER_TOO_LOW', highestIssued: '5' },
    });
    expect(tx.invoiceSequence.updateMany).not.toHaveBeenCalled();
    expect(tx.invoiceSequence.create).not.toHaveBeenCalled();
    expect(tx.financeSettings.update).not.toHaveBeenCalled();
  });

  it('throws 409 ConflictException when conditional updateMany matches no row', async () => {
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ id: 'fs-1' }]),
      site: {
        findFirst: jest.fn().mockResolvedValue({ timezone: 'Europe/Vienna' }),
      },
      invoiceSequence: {
        findFirst: jest
          .fn()
          .mockResolvedValueOnce({ current: 5 })
          .mockResolvedValue({ current: 8 }),
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
        create: jest.fn(),
      },
      financeSettings: {
        findFirst: jest
          .fn()
          .mockResolvedValue({ invoice_prefix: 'RE-{YYYY}-' }),
        update: jest.fn(),
      },
    };
    const prisma = {
      $transaction: jest.fn(
        async (fn: (client: typeof tx) => Promise<unknown>) => fn(tx),
      ),
    } as unknown as PrismaService;
    const tenantContext = {
      getTenantId: jest.fn().mockResolvedValue(TENANT_ID),
      getAuthenticatedUser: jest.fn().mockReturnValue({ role: 'OWNER' }),
    } as unknown as TenantContextService;
    const siteContext = {
      tryGetSite: jest.fn().mockResolvedValue({ id: SITE_ID }),
    } as unknown as SiteContextService;

    const service = new FinanceService(prisma, tenantContext, siteContext);
    await expect(
      service.updateSettings({ next_invoice_number: 6 }),
    ).rejects.toMatchObject({
      response: { code: 'INVOICE_NEXT_NUMBER_TOO_LOW', highestIssued: '8' },
    });
    expect(tx.financeSettings.update).not.toHaveBeenCalled();
  });

  it('rejects ADMIN when bank_reconciliation_enabled is present', async () => {
    const prisma = {
      financeSettings: {
        update: jest.fn(),
      },
    } as unknown as PrismaService;
    const tenantContext = {
      getTenantId: jest.fn().mockResolvedValue(TENANT_ID),
      getAuthenticatedUser: jest.fn().mockReturnValue({ role: 'ADMIN' }),
    } as unknown as TenantContextService;
    const siteContext = {} as unknown as SiteContextService;

    const service = new FinanceService(prisma, tenantContext, siteContext);
    await expect(
      service.updateSettings({ bank_reconciliation_enabled: true }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.financeSettings.update).not.toHaveBeenCalled();
  });

  it('allows ADMIN to update other finance settings when bank_reconciliation_enabled is omitted', async () => {
    const prisma = {
      financeSettings: {
        update: jest.fn().mockResolvedValue({ fiscal_year_start_month: 4 }),
      },
    } as unknown as PrismaService;
    const tenantContext = {
      getTenantId: jest.fn().mockResolvedValue(TENANT_ID),
      getAuthenticatedUser: jest.fn().mockReturnValue({ role: 'ADMIN' }),
    } as unknown as TenantContextService;
    const siteContext = {} as unknown as SiteContextService;

    const service = new FinanceService(prisma, tenantContext, siteContext);
    const result = await service.updateSettings({ fiscal_year_start_month: 4 });
    expect(result).toEqual({ fiscal_year_start_month: 4 });
    expect(prisma.financeSettings.update).toHaveBeenCalledTimes(1);
  });

  function buildSettingsService(prisma: object, role = 'ADMIN') {
    return new FinanceService(
      prisma as unknown as PrismaService,
      {
        getTenantId: jest.fn().mockResolvedValue(TENANT_ID),
        getAuthenticatedUser: jest.fn().mockReturnValue({ role }),
      } as unknown as TenantContextService,
      {} as unknown as SiteContextService,
    );
  }

  it('rejects an empty invoice_prefix without touching the database (AUT-1652)', async () => {
    const prisma = {
      financeSettings: { update: jest.fn() },
      $transaction: jest.fn(),
    };
    await expect(
      buildSettingsService(prisma).updateSettings({ invoice_prefix: '   ' }),
    ).rejects.toMatchObject({ response: { code: 'INVOICE_PREFIX_INVALID' } });
    expect(prisma.financeSettings.update).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('stores the trimmed invoice_prefix for the tenant (AUT-1652)', async () => {
    const prisma = {
      financeSettings: { update: jest.fn().mockResolvedValue({}) },
    };
    await buildSettingsService(prisma).updateSettings({
      invoice_prefix: ' RE-{YYYY}- ',
    });
    expect(prisma.financeSettings.update).toHaveBeenCalledWith({
      where: { tenant_id: TENANT_ID },
      data: { invoice_prefix: 'RE-{YYYY}-' },
    });
  });

  it('rejects ADMIN when split_invoicing_enabled is present (OWNER only)', async () => {
    const prisma = {
      financeSettings: { update: jest.fn() },
    } as unknown as PrismaService;
    const tenantContext = {
      getTenantId: jest.fn().mockResolvedValue(TENANT_ID),
      getAuthenticatedUser: jest.fn().mockReturnValue({ role: 'ADMIN' }),
    } as unknown as TenantContextService;
    const service = new FinanceService(
      prisma,
      tenantContext,
      {} as unknown as SiteContextService,
    );
    await expect(
      service.updateSettings({ split_invoicing_enabled: true }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.financeSettings.update).not.toHaveBeenCalled();
  });

  it('allows OWNER to switch split_invoicing_enabled', async () => {
    const prisma = {
      financeSettings: {
        update: jest.fn().mockResolvedValue({ split_invoicing_enabled: true }),
      },
    } as unknown as PrismaService;
    const tenantContext = {
      getTenantId: jest.fn().mockResolvedValue(TENANT_ID),
      getAuthenticatedUser: jest.fn().mockReturnValue({ role: 'OWNER' }),
    } as unknown as TenantContextService;
    const service = new FinanceService(
      prisma,
      tenantContext,
      {} as unknown as SiteContextService,
    );
    await service.updateSettings({ split_invoicing_enabled: true });
    expect(prisma.financeSettings.update).toHaveBeenCalledWith({
      where: { tenant_id: TENANT_ID },
      data: { split_invoicing_enabled: true },
    });
  });

  it('AUT-2122: inventory_count_four_eyes is OWNER only', async () => {
    const build = (role: string) => {
      const prisma = {
        financeSettings: {
          update: jest
            .fn()
            .mockResolvedValue({ inventory_count_four_eyes: true }),
        },
      } as unknown as PrismaService;
      const tenantContext = {
        getTenantId: jest.fn().mockResolvedValue(TENANT_ID),
        getAuthenticatedUser: jest.fn().mockReturnValue({ role }),
      } as unknown as TenantContextService;
      return {
        prisma,
        service: new FinanceService(
          prisma,
          tenantContext,
          {} as unknown as SiteContextService,
        ),
      };
    };
    const admin = build('ADMIN');
    await expect(
      admin.service.updateSettings({ inventory_count_four_eyes: true }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(admin.prisma.financeSettings.update).not.toHaveBeenCalled();

    const owner = build('OWNER');
    await owner.service.updateSettings({ inventory_count_four_eyes: true });
    expect(owner.prisma.financeSettings.update).toHaveBeenCalledWith({
      where: { tenant_id: TENANT_ID },
      data: { inventory_count_four_eyes: true },
    });
  });

  it('allows OWNER to update bank_reconciliation_enabled', async () => {
    const prisma = {
      financeSettings: {
        update: jest
          .fn()
          .mockResolvedValue({ bank_reconciliation_enabled: true }),
      },
    } as unknown as PrismaService;
    const tenantContext = {
      getTenantId: jest.fn().mockResolvedValue(TENANT_ID),
      getAuthenticatedUser: jest.fn().mockReturnValue({ role: 'OWNER' }),
    } as unknown as TenantContextService;
    const siteContext = {} as unknown as SiteContextService;

    const service = new FinanceService(prisma, tenantContext, siteContext);
    const result = await service.updateSettings({
      bank_reconciliation_enabled: true,
    });
    expect(result).toEqual({ bank_reconciliation_enabled: true });
    expect(prisma.financeSettings.update).toHaveBeenCalledTimes(1);
  });

  it('rejects lock_date: null with 422 FISCAL_LOCK_DATE_CANNOT_REWIND when a lock_date is already set', async () => {
    const existingLock = new Date('2026-10-31T00:00:00.000Z');
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ id: 'fs-1' }]),
      financeSettings: {
        findFirst: jest.fn().mockResolvedValue({ lock_date: existingLock }),
        update: jest.fn(),
      },
    };
    const prisma = {
      $transaction: jest.fn(
        async (fn: (client: typeof tx) => Promise<unknown>) => fn(tx),
      ),
    } as unknown as PrismaService;
    const tenantContext = {
      getTenantId: jest.fn().mockResolvedValue(TENANT_ID),
      getAuthenticatedUser: jest.fn().mockReturnValue({ role: 'OWNER' }),
    } as unknown as TenantContextService;
    const siteContext = {} as unknown as SiteContextService;

    const service = new FinanceService(prisma, tenantContext, siteContext);
    await expect(
      service.updateSettings({ lock_date: null }),
    ).rejects.toMatchObject({
      status: 422,
      response: expect.objectContaining({
        code: 'FISCAL_LOCK_DATE_CANNOT_REWIND',
      }),
    });
    expect(tx.financeSettings.update).not.toHaveBeenCalled();
  });

  it('rejects an earlier lock_date with 422 FISCAL_LOCK_DATE_CANNOT_REWIND and leaves DB unchanged', async () => {
    const existingLock = new Date('2026-10-31T00:00:00.000Z');
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ id: 'fs-1' }]),
      financeSettings: {
        findFirst: jest.fn().mockResolvedValue({ lock_date: existingLock }),
        update: jest.fn(),
      },
    };
    const prisma = {
      $transaction: jest.fn(
        async (fn: (client: typeof tx) => Promise<unknown>) => fn(tx),
      ),
    } as unknown as PrismaService;
    const tenantContext = {
      getTenantId: jest.fn().mockResolvedValue(TENANT_ID),
      getAuthenticatedUser: jest.fn().mockReturnValue({ role: 'OWNER' }),
    } as unknown as TenantContextService;
    const siteContext = {} as unknown as SiteContextService;

    const service = new FinanceService(prisma, tenantContext, siteContext);
    await expect(
      service.updateSettings({ lock_date: '2026-09-30' }),
    ).rejects.toMatchObject({
      status: 422,
      response: expect.objectContaining({
        code: 'FISCAL_LOCK_DATE_CANNOT_REWIND',
      }),
    });
    expect(tx.financeSettings.update).not.toHaveBeenCalled();
  });

  describe('lock_date must be before today (AUT-1639)', () => {
    // 2026-12-06 23:30 UTC is already 2026-12-07 in Europe/Vienna.
    const NOW = new Date('2026-12-06T23:30:00.000Z');

    function buildService() {
      const tx = {
        $queryRaw: jest.fn().mockResolvedValue([{ id: 'fs-1' }]),
        financeSettings: {
          findFirst: jest.fn().mockResolvedValue({ lock_date: null }),
          update: jest.fn().mockResolvedValue({ id: 'fs-1' }),
        },
      };
      const prisma = {
        $transaction: jest.fn(
          async (fn: (client: typeof tx) => Promise<unknown>) => fn(tx),
        ),
      } as unknown as PrismaService;
      const tenantContext = {
        getTenantId: jest.fn().mockResolvedValue(TENANT_ID),
        getAuthenticatedUser: jest.fn().mockReturnValue({ role: 'OWNER' }),
      } as unknown as TenantContextService;
      const siteContext = {} as unknown as SiteContextService;
      return {
        tx,
        service: new FinanceService(prisma, tenantContext, siteContext),
      };
    }

    beforeEach(() => {
      jest.useFakeTimers({ now: NOW });
    });
    afterEach(() => {
      jest.useRealTimers();
    });

    it.each([
      { label: 'a future date', next: '2026-12-31' },
      { label: 'today in the site time zone', next: '2026-12-07' },
      {
        label: 'today as an offset timestamp',
        next: '2026-12-07T00:30:00+01:00',
      },
    ])(
      'rejects $label with 422 FISCAL_LOCK_DATE_MUST_BE_PAST',
      async ({ next }) => {
        const { tx, service } = buildService();
        await expect(
          service.updateSettings({ lock_date: next }),
        ).rejects.toMatchObject({
          status: 422,
          response: expect.objectContaining({
            code: 'FISCAL_LOCK_DATE_MUST_BE_PAST',
          }),
        });
        expect(tx.financeSettings.update).not.toHaveBeenCalled();
      },
    );

    it('accepts a stored future lock_date sent back unchanged', async () => {
      const { tx, service } = buildService();
      tx.financeSettings.findFirst.mockResolvedValue({
        lock_date: new Date('2026-12-31T00:00:00.000Z'),
        invoice_prefix: 'RE-',
      });
      await service.updateSettings({ lock_date: '2026-12-31' });
      expect(tx.financeSettings.update).toHaveBeenCalledTimes(1);
    });

    it('rejects a different future lock_date even when a future lock is stored', async () => {
      const { tx, service } = buildService();
      tx.financeSettings.findFirst.mockResolvedValue({
        lock_date: new Date('2026-12-31T00:00:00.000Z'),
      });
      await expect(
        service.updateSettings({ lock_date: '2027-01-31' }),
      ).rejects.toMatchObject({
        response: expect.objectContaining({
          code: 'FISCAL_LOCK_DATE_MUST_BE_PAST',
        }),
      });
      expect(tx.financeSettings.update).not.toHaveBeenCalled();
    });

    function buildValidateService(lockDate: Date) {
      const prisma = {
        financeSettings: {
          findFirst: jest.fn().mockResolvedValue({ lock_date: lockDate }),
        },
      } as unknown as PrismaService;
      const tenantContext = {
        getTenantId: jest.fn().mockResolvedValue(TENANT_ID),
      } as unknown as TenantContextService;
      return new FinanceService(
        prisma,
        tenantContext,
        {} as SiteContextService,
      );
    }

    it.each([
      {
        label: 'a transaction dated today',
        date: new Date('2026-12-06T23:30:00.000Z'),
      },
      {
        label: 'the day after the lock date',
        date: new Date('2026-12-01T00:00:00.000Z'),
      },
      {
        label: 'noon the day after the lock date',
        date: new Date('2026-12-01T12:00:00.000Z'),
      },
      {
        label: 'the lock day evening (already 1 December in Vienna)',
        date: new Date('2026-11-30T23:30:00.000Z'),
      },
    ])('keeps $label postable with lock_date 2026-11-30', async ({ date }) => {
      const service = buildValidateService(
        new Date('2026-11-30T00:00:00.000Z'),
      );
      await expect(
        service.validateTransactionDate(date),
      ).resolves.toBeUndefined();
    });

    it.each([
      '2026-11-30T00:00:00.000Z',
      '2026-11-30T10:00:00.000Z',
      '2026-11-30T12:00:00.000Z',
    ])(
      'blocks %s on the lock day with FISCAL_PERIOD_LOCKED (AUT-2225)',
      async (iso) => {
        const service = buildValidateService(
          new Date('2026-11-30T00:00:00.000Z'),
        );
        await expect(
          service.validateTransactionDate(new Date(iso)),
        ).rejects.toMatchObject({
          response: expect.objectContaining({ code: 'FISCAL_PERIOD_LOCKED' }),
        });
      },
    );

    it('stores a timestamp lock_date as start of day UTC of that calendar day', async () => {
      const { tx, service } = buildService();
      await service.updateSettings({ lock_date: '2026-12-06T15:45:00.000Z' });
      expect(tx.financeSettings.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            lock_date: new Date('2026-12-06T00:00:00.000Z'),
          }),
        }),
      );
    });

    it('accepts yesterday in the site time zone', async () => {
      const { tx, service } = buildService();
      await service.updateSettings({ lock_date: '2026-12-06' });
      expect(tx.financeSettings.update).toHaveBeenCalledTimes(1);
    });
  });

  it.each([
    { label: 'first set', current: null, next: '2026-10-31' },
    {
      label: 'forward move',
      current: new Date('2026-10-31T00:00:00.000Z'),
      next: '2026-11-30',
    },
    {
      label: 'same day',
      current: new Date('2026-10-31T00:00:00.000Z'),
      next: '2026-10-31',
    },
  ])('allows $label for lock_date', async ({ current, next }) => {
    const updatedRow = { id: 'fs-1', lock_date: new Date(next) };
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ id: 'fs-1' }]),
      financeSettings: {
        findFirst: jest.fn().mockResolvedValue({ lock_date: current }),
        update: jest.fn().mockResolvedValue(updatedRow),
      },
    };
    const prisma = {
      $transaction: jest.fn(
        async (fn: (client: typeof tx) => Promise<unknown>) => fn(tx),
      ),
    } as unknown as PrismaService;
    const tenantContext = {
      getTenantId: jest.fn().mockResolvedValue(TENANT_ID),
      getAuthenticatedUser: jest.fn().mockReturnValue({ role: 'OWNER' }),
    } as unknown as TenantContextService;
    const siteContext = {} as unknown as SiteContextService;

    const service = new FinanceService(prisma, tenantContext, siteContext);
    const result = await service.updateSettings({ lock_date: next });
    expect(result).toEqual(updatedRow);
    expect(tx.financeSettings.update).toHaveBeenCalledWith({
      where: { tenant_id: TENANT_ID },
      data: { lock_date: new Date(next) },
    });
  });

  it('has no migration file touching lock_date outside initial finance module creation', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const migrationsDir = path.resolve(process.cwd(), 'prisma/migrations');
    const entries = fs.readdirSync(migrationsDir, { withFileTypes: true });
    const touchingLockDate = entries
      .filter((entry) => entry.isDirectory())
      .map((entry) => {
        const sqlPath = path.join(migrationsDir, entry.name, 'migration.sql');
        return {
          name: entry.name,
          sql: fs.existsSync(sqlPath) ? fs.readFileSync(sqlPath, 'utf8') : '',
        };
      })
      .filter(({ sql }) => sql.includes('lock_date'))
      .map(({ name }) => name);

    expect(touchingLockDate).toEqual(['20260130202423_add_finance_module']);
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

  function build(revenueGroup: Record<string, jest.Mock>) {
    const prisma = {
      revenueGroup,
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
