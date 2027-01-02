import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ForbiddenException } from '@nestjs/common';
import { FinanceService } from './finance.service.js';
import {
  calendarYearInTimeZone,
  generateInvoiceNumber,
} from '../sales/helpers/invoice-number.helpers.js';
import { asMember } from './closing-permission.spec.support.js';
import { createFinanceFakeTx } from './legal-entity-finance-settings.spec.support.js';
import type { TenantContextService } from '../common/services/tenant-context.service.js';
import type { SiteContextService } from '../site/site-context.service.js';

const TENANT_ID = 'tenant-1';
const SITE_SALES = 'site-sales';
const SITE_WORKSHOP = 'site-workshop';
const LE_SALES = 'le-sales';
const LE_WORKSHOP = 'le-workshop';
// 2026-12-06 23:30 UTC is already 2026-12-07 in Europe/Vienna.
const NOW = new Date('2026-12-06T23:30:00.000Z');
const OPEN_LOCK = new Date('2026-10-31T00:00:00.000Z');

function build(
  options: {
    role?: string;
    activeSite?: string | null;
    salesLock?: Date | null;
    workshopLock?: Date | null;
    entities?: Array<{ id: string }>;
    invoiceNumbers?: string[];
  } = {},
) {
  const fake = createFinanceFakeTx({
    tenantId: TENANT_ID,
    invoiceNumbers: options.invoiceNumbers,
    entities: options.entities ?? [{ id: LE_SALES }, { id: LE_WORKSHOP }],
    sites: { [SITE_SALES]: LE_SALES, [SITE_WORKSHOP]: LE_WORKSHOP },
    entityRows: options.entities
      ? []
      : [
          {
            legal_entity_id: LE_SALES,
            invoice_prefix: 'RE-{YYYY}-',
            lock_date: options.salesLock ?? null,
          },
          {
            legal_entity_id: LE_WORKSHOP,
            invoice_prefix: 'RE2-{YYYY}-',
            lock_date: options.workshopLock ?? null,
          },
        ],
  });
  const tenantContext = {
    getTenantId: vi.fn().mockResolvedValue(TENANT_ID),
    getAuthenticatedUser: vi
      .fn()
      .mockReturnValue({ role: options.role ?? 'OWNER' }),
  } as unknown as TenantContextService;
  const activeSite =
    options.activeSite === undefined ? SITE_SALES : options.activeSite;
  const siteContext = {
    tryGetSite: vi
      .fn()
      .mockResolvedValue(activeSite ? { id: activeSite } : null),
  } as unknown as SiteContextService;
  return {
    ...fake,
    service: new FinanceService(fake.prisma, tenantContext, siteContext),
    row: (entityId: string) =>
      fake.entityRows.find((r) => r.legal_entity_id === entityId),
  };
}

describe('FinanceService settings per legal entity (AUT-1651)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  describe('getSettings', () => {
    it('returns the series and lock date of the legal entity of the active site', async () => {
      const { service } = build({ activeSite: SITE_WORKSHOP });
      const result = await service.getSettings();
      expect(result).toMatchObject({
        legal_entity_id: LE_WORKSHOP,
        invoice_prefix: 'RE2-{YYYY}-',
      });
    });

    it('returns the explicitly requested legal entity', async () => {
      const { service } = build({ workshopLock: OPEN_LOCK });
      const result = await service.getSettings(LE_WORKSHOP);
      expect(result).toMatchObject({
        legal_entity_id: LE_WORKSHOP,
        lock_date: OPEN_LOCK,
      });
    });

    it('lists the active legal entities for the picker', async () => {
      const { service } = build();
      const result = await service.getSettings();
      expect(result.legal_entities).toEqual([
        { id: LE_SALES, name: LE_SALES },
        { id: LE_WORKSHOP, name: LE_WORKSHOP },
      ]);
    });

    it('rejects a legal entity of another tenant with 404', async () => {
      const { service } = build();
      await expect(service.getSettings('le-foreign')).rejects.toMatchObject({
        status: 404,
      });
    });

    it('creates the settings of a legal entity without row with a free prefix', async () => {
      const { service, entityRows } = build({
        entities: [{ id: LE_SALES }, { id: LE_WORKSHOP }],
      });
      await service.getSettings(LE_SALES);
      const second = await service.getSettings(LE_WORKSHOP);
      expect(entityRows.map((r) => r.invoice_prefix)).toEqual([
        'RE-{YYYY}-',
        'RE2-{YYYY}-',
      ]);
      expect(second.invoice_prefix).toBe('RE2-{YYYY}-');
    });
  });

  describe('lock date', () => {
    it('stores the lock date for the requested entity only', async () => {
      const { service, row } = build();
      await service.updateSettings({ lock_date: '2026-11-30' }, LE_WORKSHOP);
      expect(row(LE_WORKSHOP)?.lock_date).toEqual(
        new Date('2026-11-30T00:00:00.000Z'),
      );
      expect(row(LE_SALES)?.lock_date).toBeNull();
    });

    it('mirrors the primary entity into the tenant-wide row only', async () => {
      const { service, tenantRow } = build();
      await service.updateSettings({ lock_date: '2026-11-30' }, LE_WORKSHOP);
      expect(tenantRow.lock_date).toBeNull();
      await service.updateSettings({ lock_date: '2026-11-30' }, LE_SALES);
      expect(tenantRow.lock_date).toEqual(new Date('2026-11-30T00:00:00.000Z'));
    });

    it('does not block a transaction of the other legal entity', async () => {
      const { service } = build({
        salesLock: new Date('2026-11-30T00:00:00.000Z'),
        activeSite: SITE_WORKSHOP,
      });
      await expect(
        service.validateTransactionDate(new Date('2026-11-15T10:00:00.000Z')),
      ).resolves.toBeUndefined();
    });

    it('blocks a transaction of the locked legal entity with FISCAL_PERIOD_LOCKED', async () => {
      const { service } = build({
        salesLock: new Date('2026-11-30T00:00:00.000Z'),
        activeSite: SITE_SALES,
      });
      await expect(
        service.validateTransactionDate(new Date('2026-11-15T10:00:00.000Z')),
      ).rejects.toMatchObject({
        response: expect.objectContaining({ code: 'FISCAL_PERIOD_LOCKED' }),
      });
    });

    it('goes by the closing date of the company of the booking (AUT-4900)', async () => {
      const { service, tx, row, mocks } = build();
      row(LE_SALES)!.closing_date = new Date('2026-11-30T00:00:00.000Z');
      const book = (role: string, entity: string) =>
        asMember(role, () =>
          service.validateTransactionDate(
            new Date('2026-11-15T10:00:00.000Z'),
            tx,
            entity,
          ),
        );

      await expect(book('SALES', LE_SALES)).rejects.toMatchObject({
        response: { code: 'FISCAL_PERIOD_IN_CLOSING', lockDay: '2026-11-30' },
      });
      // Under the row lock the closing date is set with.
      expect(mocks.$queryRaw).toHaveBeenCalledTimes(1);
      await expect(book('SALES', LE_WORKSHOP)).resolves.toBeUndefined();
      await expect(book('ACCOUNTING', LE_SALES)).resolves.toBeUndefined();
    });

    it('takes the row lock for yesterday right after midnight in Vienna (AUT-4900)', async () => {
      const { service, tx, mocks } = build();
      vi.setSystemTime(new Date('2026-12-07T23:30:00.000Z'));
      const book = (day: string) =>
        service.validateTransactionDate(
          new Date(`${day}T00:00:00.000Z`),
          tx,
          LE_SALES,
        );

      await book('2026-12-08');
      expect(mocks.$queryRaw).not.toHaveBeenCalled();
      await book('2026-12-07');
      expect(mocks.$queryRaw).toHaveBeenCalledTimes(1);
    });

    it('validates against an explicit legal entity regardless of the site', async () => {
      const { service, tx } = build({
        workshopLock: new Date('2026-11-30T00:00:00.000Z'),
        activeSite: SITE_SALES,
      });
      await expect(
        service.validateTransactionDate(
          new Date('2026-11-15T10:00:00.000Z'),
          tx,
          LE_WORKSHOP,
        ),
      ).rejects.toMatchObject({
        response: expect.objectContaining({ code: 'FISCAL_PERIOD_LOCKED' }),
      });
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
        const { service, row } = build();
        await expect(
          service.updateSettings({ lock_date: next }),
        ).rejects.toMatchObject({
          status: 422,
          response: expect.objectContaining({
            code: 'FISCAL_LOCK_DATE_MUST_BE_PAST',
          }),
        });
        expect(row(LE_SALES)?.lock_date).toBeNull();
      },
    );

    it('accepts a stored future lock date sent back unchanged', async () => {
      const future = new Date('2026-12-31T00:00:00.000Z');
      const { service, row } = build({ salesLock: future });
      await service.updateSettings({ lock_date: '2026-12-31' });
      expect(row(LE_SALES)?.lock_date).toEqual(future);
    });

    it('rejects a different future lock date even when a future lock is stored', async () => {
      const { service } = build({
        salesLock: new Date('2026-12-31T00:00:00.000Z'),
      });
      await expect(
        service.updateSettings({ lock_date: '2027-01-31' }),
      ).rejects.toMatchObject({
        response: expect.objectContaining({
          code: 'FISCAL_LOCK_DATE_MUST_BE_PAST',
        }),
      });
    });

    it.each([
      { label: 'clearing it', next: null },
      { label: 'an earlier date', next: '2026-09-30' },
    ])(
      'rejects $label with 422 FISCAL_LOCK_DATE_CANNOT_REWIND',
      async ({ next }) => {
        const { service, row } = build({ salesLock: OPEN_LOCK });
        await expect(
          service.updateSettings({ lock_date: next }),
        ).rejects.toMatchObject({
          status: 422,
          response: expect.objectContaining({
            code: 'FISCAL_LOCK_DATE_CANNOT_REWIND',
          }),
        });
        expect(row(LE_SALES)?.lock_date).toEqual(OPEN_LOCK);
      },
    );

    it.each([
      { label: 'first set', current: null, next: '2026-10-31' },
      { label: 'forward move', current: OPEN_LOCK, next: '2026-11-30' },
      { label: 'same day', current: OPEN_LOCK, next: '2026-10-31' },
    ])('allows $label', async ({ current, next }) => {
      const { service, row } = build({ salesLock: current });
      const result = await service.updateSettings({ lock_date: next });
      expect(row(LE_SALES)?.lock_date).toEqual(
        new Date(`${next}T00:00:00.000Z`),
      );
      expect(result.legal_entity_id).toBe(LE_SALES);
    });

    it('stores a timestamp as start of day UTC of that calendar day', async () => {
      const { service, row } = build();
      await service.updateSettings({ lock_date: '2026-12-06T15:45:00.000Z' });
      expect(row(LE_SALES)?.lock_date).toEqual(
        new Date('2026-12-06T00:00:00.000Z'),
      );
    });
  });

  describe('advanceLockDate (AUT-2891)', () => {
    it('moves the lock date of the requested entity without an admin role', async () => {
      const { service, row } = build({ role: 'ACCOUNTING' });
      await expect(
        service.advanceLockDate('2026-11-30', LE_WORKSHOP),
      ).resolves.toEqual({
        legal_entity_id: LE_WORKSHOP,
        lock_date: '2026-11-30',
      });
      expect(row(LE_WORKSHOP)?.lock_date).toEqual(
        new Date('2026-11-30T00:00:00.000Z'),
      );
      expect(row(LE_SALES)?.lock_date).toBeNull();
    });

    it.each([
      ['moves an earlier closing date along', '2026-10-31', '2026-11-30'],
      ['keeps a later closing date', '2026-12-05', '2026-12-05'],
    ])('the final lock %s (AUT-4900)', async (_name, before, after) => {
      const { service, row } = build({ role: 'ACCOUNTING' });
      row(LE_SALES)!.closing_date = new Date(`${before}T00:00:00.000Z`);

      await service.advanceLockDate('2026-11-30');

      expect(row(LE_SALES)?.closing_date).toEqual(
        new Date(`${after}T00:00:00.000Z`),
      );
      expect(row(LE_WORKSHOP)?.closing_date).toBeNull();
    });

    it.each([
      { next: '2026-09-30', code: 'FISCAL_LOCK_DATE_CANNOT_REWIND' },
      { next: '2026-12-07', code: 'FISCAL_LOCK_DATE_MUST_BE_PAST' },
    ])('rejects $next with 422 $code', async ({ next, code }) => {
      const { service, row } = build({
        role: 'ACCOUNTING',
        salesLock: OPEN_LOCK,
      });
      await expect(service.advanceLockDate(next)).rejects.toMatchObject({
        status: 422,
        response: expect.objectContaining({ code }),
      });
      expect(row(LE_SALES)?.lock_date).toEqual(OPEN_LOCK);
    });

    it('rejects a legal entity of another tenant with 404', async () => {
      const { service } = build({ role: 'ACCOUNTING' });
      await expect(
        service.advanceLockDate('2026-11-30', 'le-foreign'),
      ).rejects.toMatchObject({ status: 404 });
    });

    it('rejects a tenant without legal entity with 404', async () => {
      const { service } = build({
        role: 'ACCOUNTING',
        entities: [],
        activeSite: null,
      });
      await expect(
        service.advanceLockDate('2026-11-30'),
      ).rejects.toMatchObject({ status: 404 });
    });
  });

  describe('invoice number series', () => {
    const year = calendarYearInTimeZone(NOW, 'Europe/Vienna');

    function withSequence(current: number, entityId = LE_SALES) {
      const ctx = build();
      ctx.sequenceRows.push({
        id: 'seq-0',
        tenant_id: TENANT_ID,
        legal_entity_id: entityId,
        year,
        current,
      });
      return ctx;
    }

    it('advances the counter of the entity conditionally', async () => {
      const { service, sequenceRows, row } = withSequence(5);
      const result = await service.updateSettings({
        next_invoice_number: 4513,
      });
      expect(result.next_invoice_number).toBe(4513);
      expect(sequenceRows[0].current).toBe(4512);
      expect(row(LE_SALES)?.next_invoice_number).toBe(4513);
    });

    it('creates the counter of an entity without issued invoices', async () => {
      const { service, sequenceRows } = build();
      await service.updateSettings({ next_invoice_number: 100 }, LE_WORKSHOP);
      expect(sequenceRows).toEqual([
        expect.objectContaining({ legal_entity_id: LE_WORKSHOP, current: 99 }),
      ]);
    });

    it('does not touch the counter of the other entity', async () => {
      const { service, sequenceRows } = withSequence(5, LE_SALES);
      await service.updateSettings({ next_invoice_number: 50 }, LE_WORKSHOP);
      expect(
        sequenceRows.find((r) => r.legal_entity_id === LE_SALES)?.current,
      ).toBe(5);
    });

    const YEAR = calendarYearInTimeZone(NOW, 'Europe/Vienna');

    function issue(
      ctx: ReturnType<typeof build>,
      number: string,
      tenantId = TENANT_ID,
    ) {
      ctx.invoiceRows.push({
        id: `inv-${number}-${tenantId}`,
        tenant_id: tenantId,
        invoice_number: number,
      });
    }

    it('rejects a next number not above the highest issued invoice with 409', async () => {
      const ctx = withSequence(5);
      issue(ctx, `RE-${YEAR}-0005`);
      await expect(
        ctx.service.updateSettings({ next_invoice_number: 5 }),
      ).rejects.toMatchObject({
        response: { code: 'INVOICE_NEXT_NUMBER_TOO_LOW', highestIssued: '5' },
      });
      expect(ctx.mocks.invoiceSequence.updateMany).not.toHaveBeenCalled();
      expect(ctx.row(LE_SALES)?.next_invoice_number).toBe(1);
    });

    it('lets a mistyped jump be taken back to the highest issued invoice + 1', async () => {
      const ctx = withSequence(500);
      issue(ctx, `RE-${YEAR}-0500`);
      await ctx.service.updateSettings({ next_invoice_number: 900_501 });
      expect(ctx.sequenceRows[0].current).toBe(900_500);

      const result = await ctx.service.updateSettings({
        next_invoice_number: 501,
      });
      expect(result.next_invoice_number).toBe(501);
      expect(ctx.sequenceRows[0].current).toBe(500);
    });

    it('compares numbers numerically, beyond the four-digit padding', async () => {
      const ctx = withSequence(10_000);
      issue(ctx, `RE-${YEAR}-9999`);
      issue(ctx, `RE-${YEAR}-10000`);
      await expect(
        ctx.service.updateSettings({ next_invoice_number: 10_000 }),
      ).rejects.toMatchObject({ response: { highestIssued: '10000' } });
    });

    it('ignores invoices of another tenant, another series and another year', async () => {
      const ctx = withSequence(900);
      issue(ctx, `RE-${YEAR}-0800`, 'tenant-2');
      issue(ctx, `RE2-${YEAR}-0700`);
      issue(ctx, `RE-${YEAR - 1}-0600`);
      issue(ctx, `RE-${YEAR}-7-CORRECTION`);
      await ctx.service.updateSettings({ next_invoice_number: 1 });
      expect(ctx.sequenceRows[0].current).toBe(0);
    });

    it('locks the entity settings row before reading the issued numbers', async () => {
      const { service, mocks } = withSequence(5);
      await service.updateSettings({ next_invoice_number: 3 });
      expect(
        mocks.legalEntityFinanceSettings.update.mock.invocationCallOrder[0],
      ).toBeLessThan(mocks.invoice.findMany.mock.invocationCallOrder[0]);
    });

    it('takes back a number with more than six digits only above the issued one', async () => {
      const ctx = withSequence(1_000_000);
      issue(ctx, `RE-${YEAR}-1000000`);
      await expect(
        ctx.service.updateSettings({ next_invoice_number: 500 }),
      ).rejects.toMatchObject({ response: { highestIssued: '1000000' } });
    });

    it('ignores a longer number the series never counted to', async () => {
      const ctx = withSequence(3);
      issue(ctx, `RE-${YEAR}-20260001`);
      await ctx.service.updateSettings({ next_invoice_number: 2 });
      expect(ctx.sequenceRows[0].current).toBe(1);
    });

    it('rejects a prefix change back to one with higher numbers and keeps the counter', async () => {
      const ctx = withSequence(2);
      issue(ctx, `ALT-${YEAR}-0040`);
      await expect(
        ctx.service.updateSettings({ invoice_prefix: 'ALT-{YYYY}-' }),
      ).rejects.toMatchObject({
        response: {
          code: 'INVOICE_NUMBER_ALREADY_USED',
          nextFreeNumber: '41',
        },
      });
      expect(ctx.sequenceRows[0].current).toBe(2);
    });

    it('keeps the counter when the new prefix has no higher number', async () => {
      const ctx = withSequence(12);
      await ctx.service.updateSettings({ invoice_prefix: 'NEU-{YYYY}-' });
      expect(ctx.sequenceRows[0].current).toBe(12);
    });

    it('stores the trimmed prefix for the entity and mirrors the primary one', async () => {
      const { service, row, tenantRow } = build();
      await service.updateSettings({ invoice_prefix: ' VK-{YYYY}- ' });
      expect(row(LE_SALES)?.invoice_prefix).toBe('VK-{YYYY}-');
      expect(tenantRow.invoice_prefix).toBe('VK-{YYYY}-');
    });

    it('rejects a prefix already used by another legal entity with 409', async () => {
      const { service, row } = build();
      await expect(
        service.updateSettings({ invoice_prefix: 'RE2-{YYYY}-' }),
      ).rejects.toMatchObject({
        response: { code: 'INVOICE_PREFIX_IN_USE' },
      });
      expect(row(LE_SALES)?.invoice_prefix).toBe('RE-{YYYY}-');
    });

    it('rejects an empty prefix without touching the database', async () => {
      const { service, mocks } = build();
      await expect(
        service.updateSettings({ invoice_prefix: '   ' }),
      ).rejects.toMatchObject({ response: { code: 'INVOICE_PREFIX_INVALID' } });
      expect(mocks.financeSettings.update).not.toHaveBeenCalled();
    });
  });

  describe('tenant-wide flags and roles', () => {
    it.each([
      'bank_reconciliation_enabled',
      'split_invoicing_enabled',
      'inventory_count_four_eyes',
    ] as const)(
      'rejects ADMIN when %s is present (OWNER only)',
      async (key) => {
        const { service, mocks } = build({ role: 'ADMIN' });
        await expect(
          service.updateSettings({ [key]: true }),
        ).rejects.toBeInstanceOf(ForbiddenException);
        expect(mocks.financeSettings.update).not.toHaveBeenCalled();
      },
    );

    it('lets OWNER switch a flag without touching the series or the lock', async () => {
      const { service, mocks, row } = build();
      await service.updateSettings({ split_invoicing_enabled: true });
      expect(mocks.financeSettings.update).toHaveBeenCalledWith({
        where: { tenant_id: TENANT_ID },
        data: { split_invoicing_enabled: true },
      });
      expect(row(LE_SALES)?.invoice_prefix).toBe('RE-{YYYY}-');
    });

    it('lets ADMIN change other finance settings', async () => {
      const { service, mocks } = build({ role: 'ADMIN' });
      await service.updateSettings({ fiscal_year_start_month: 4 });
      expect(mocks.financeSettings.update).toHaveBeenCalledWith({
        where: { tenant_id: TENANT_ID },
        data: { fiscal_year_start_month: 4 },
      });
    });
  });
});

describe('migration guard', () => {
  it('only the finance module and AUT-1651 migrations touch lock_date', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const migrationsDir = path.resolve(process.cwd(), 'prisma/migrations');
    const touching = fs
      .readdirSync(migrationsDir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .filter((entry) => {
        const sqlPath = path.join(migrationsDir, entry.name, 'migration.sql');
        return (
          fs.existsSync(sqlPath) &&
          fs.readFileSync(sqlPath, 'utf8').includes('lock_date')
        );
      })
      .map((entry) => entry.name);

    // AUT-1651 only copies the existing tenant lock date into the per-entity table.
    expect(touching).toEqual([
      '20260130202423_add_finance_module',
      '20261214090000_aut1651_per_legal_entity_invoice_series',
    ]);
  });
});

describe('FinanceService default revenue groups (AUT-2595)', () => {
  it('rejects a default group that is not an active group of the tenant', async () => {
    const { service, prisma } = build();
    Object.assign(prisma, {
      revenueGroup: { count: vi.fn().mockResolvedValue(0) },
    });
    await expect(
      service.updateSettings({ default_revenue_group_labor_id: 999 }),
    ).rejects.toMatchObject({
      response: { code: 'DEFAULT_REVENUE_GROUP_INVALID' },
    });
  });

  it('lets an admin clear a default group without any lookup', async () => {
    const { service, prisma } = build({ role: 'ADMIN' });
    const count = vi.fn();
    Object.assign(prisma, { revenueGroup: { count } });
    await service.updateSettings({ default_revenue_group_labor_id: null });
    expect(count).not.toHaveBeenCalled();
  });
});

describe('invoice number in the new year (AUT-3467)', () => {
  // Vienna is already 2027-01-05; the stored number is still the 2026 snapshot.
  const JANUARY = new Date('2027-01-05T09:00:00.000Z');

  function buildStale() {
    const ctx = build();
    for (const entityId of [LE_SALES, LE_WORKSHOP]) {
      ctx.sequenceRows.push({
        id: `seq-${entityId}`,
        tenant_id: TENANT_ID,
        legal_entity_id: entityId,
        year: 2026,
        current: 77,
      });
      const row = ctx.row(entityId);
      if (row) row.next_invoice_number = 78;
    }
    return ctx;
  }

  beforeEach(() => {
    vi.useFakeTimers({ now: JANUARY });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('reads 1 for each legal entity as the 2027 series has no counter yet', async () => {
    const { service } = buildStale();
    await expect(service.getSettings(LE_SALES)).resolves.toMatchObject({
      next_invoice_number: 1,
    });
    await expect(service.getSettings(LE_WORKSHOP)).resolves.toMatchObject({
      next_invoice_number: 1,
    });
  });

  it('reads the counter of the current year once invoices exist', async () => {
    const { service, sequenceRows } = buildStale();
    sequenceRows.push({
      id: 'seq-2027',
      tenant_id: TENANT_ID,
      legal_entity_id: LE_SALES,
      year: 2027,
      current: 3,
    });
    await expect(service.getSettings(LE_SALES)).resolves.toMatchObject({
      next_invoice_number: 4,
    });
    await expect(service.getSettings(LE_WORKSHOP)).resolves.toMatchObject({
      next_invoice_number: 1,
    });
  });

  it('saving only the lock date creates no counter and keeps the series at 1', async () => {
    const { service, sequenceRows, mocks } = buildStale();
    const result = await service.updateSettings(
      { lock_date: '2026-12-31' },
      LE_SALES,
    );
    expect(result.next_invoice_number).toBe(1);
    expect(result.lock_date).toEqual(new Date('2026-12-31T00:00:00.000Z'));
    expect(mocks.invoiceSequence.create).not.toHaveBeenCalled();
    expect(mocks.invoiceSequence.updateMany).not.toHaveBeenCalled();
    expect(sequenceRows.filter((r) => r.year === 2027)).toEqual([]);
  });

  it('ignores the 2027 counter of another tenant', async () => {
    const { service, sequenceRows } = buildStale();
    sequenceRows.push({
      id: 'seq-other-tenant',
      tenant_id: 'tenant-2',
      legal_entity_id: LE_SALES,
      year: 2027,
      current: 40,
    });
    await expect(service.getSettings(LE_SALES)).resolves.toMatchObject({
      next_invoice_number: 1,
    });
  });

  it('shows the number the issuance gives for a prefix without year', async () => {
    const { service, row, sequenceRows } = buildStale();
    const entity = row(LE_SALES);
    if (entity) entity.invoice_prefix = 'RE-';
    await expect(service.getSettings(LE_SALES)).resolves.toMatchObject({
      next_invoice_number: 1,
    });
    sequenceRows.push({
      id: 'seq-year-0',
      tenant_id: TENANT_ID,
      legal_entity_id: LE_SALES,
      year: 0,
      current: 4,
    });
    await expect(service.getSettings(LE_SALES)).resolves.toMatchObject({
      next_invoice_number: 5,
    });
  });

  it('issues RE-2027-0001 after only the lock date was saved', async () => {
    const { service, tx } = buildStale();
    await service.updateSettings({ lock_date: '2026-12-31' }, LE_SALES);
    await expect(
      generateInvoiceNumber(tx, TENANT_ID, { legalEntityId: LE_SALES }),
    ).resolves.toBe('RE-2027-0001');
    await expect(service.getSettings(LE_SALES)).resolves.toMatchObject({
      next_invoice_number: 2,
    });
  });
});

describe('number series against issued invoices (AUT-3468)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const year = calendarYearInTimeZone(NOW, 'Europe/Vienna');
  const issued = Array.from(
    { length: 78 },
    (_, index) => `RE-${year}-${String(index + 1).padStart(4, '0')}`,
  );

  it('rejects a literal year prefix whose first number is taken and names the free one', async () => {
    const { service, row, mocks } = build({ invoiceNumbers: issued });

    await expect(
      service.updateSettings({
        invoice_prefix: `RE-${year}-`,
        next_invoice_number: 1,
      }),
    ).rejects.toMatchObject({
      status: 409,
      response: {
        code: 'INVOICE_NUMBER_ALREADY_USED',
        takenNumber: `RE-${year}-0001`,
        nextFreeNumber: '79',
        legalEntityId: LE_SALES,
      },
    });
    expect(row(LE_SALES)?.invoice_prefix).toBe('RE-{YYYY}-');
    expect(mocks.invoice.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ tenant_id: TENANT_ID }),
      }),
    );
  });

  it('rejects a changed prefix alone when its circle starts at a taken number', async () => {
    const { service } = build({ invoiceNumbers: issued });

    await expect(
      service.updateSettings({ invoice_prefix: `RE-${year}-` }),
    ).rejects.toMatchObject({
      response: { code: 'INVOICE_NUMBER_ALREADY_USED', nextFreeNumber: '79' },
    });
  });

  it('accepts the named free number', async () => {
    const { service, row } = build({ invoiceNumbers: issued });

    await service.updateSettings({
      invoice_prefix: `RE-${year}-`,
      next_invoice_number: 79,
    });

    expect(row(LE_SALES)?.invoice_prefix).toBe(`RE-${year}-`);
  });

  it('accepts a prefix without issued invoices and ignores other digit formats', async () => {
    const { service, row } = build({
      invoiceNumbers: [`AR-${year}0001`, 'AR-1', 'AR-X'],
    });

    await service.updateSettings({
      invoice_prefix: 'AR-',
      next_invoice_number: 1,
    });

    expect(row(LE_SALES)?.invoice_prefix).toBe('AR-');
  });
});
