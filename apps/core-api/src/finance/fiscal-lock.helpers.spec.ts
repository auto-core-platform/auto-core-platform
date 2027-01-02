import { beforeEach, describe, expect, it, vi } from 'vitest';
import { UnprocessableEntityException } from '@nestjs/common';
import { TenantContextStorage } from '../common/services/tenant-context.storage.js';
import { asMember } from './closing-permission.spec.support.js';
import {
  isInLockedFiscalPeriod,
  loadFiscalLock,
  lockFinanceSettingsAndAssertOpen,
} from './fiscal-lock.helpers.js';

describe('isInLockedFiscalPeriod (AUT-2225)', () => {
  const day = new Date('2026-11-30T00:00:00.000Z');
  const lock = { day, lockDate: day };

  it.each([
    '2026-11-30T00:00:00.000Z',
    '2026-11-30T10:00:00.000Z',
    '2026-11-30T12:00:00.000Z',
    '2026-11-29T12:00:00.000Z',
  ])('locks %s', (iso) => {
    expect(isInLockedFiscalPeriod(new Date(iso), lock)).toBe(true);
  });

  it.each(['2026-12-01T12:00:00.000Z', '2026-11-30T23:30:00.000Z'])(
    'keeps %s open (already 1 December in Vienna)',
    (iso) => {
      expect(isInLockedFiscalPeriod(new Date(iso), lock)).toBe(false);
    },
  );

  it('is open without lock date', () => {
    expect(isInLockedFiscalPeriod(new Date('2020-01-01'), null)).toBe(false);
  });
});

describe('lockFinanceSettingsAndAssertOpen', () => {
  const tx = {
    $queryRaw: vi.fn(),
    financeSettings: {
      findFirst: vi.fn(),
    },
    legalEntityFinanceSettings: {
      findFirst: vi.fn(),
    },
    legalEntity: {
      findFirst: vi.fn(),
    },
  };

  beforeEach(() => {
    vi.clearAllMocks();
    tx.$queryRaw.mockResolvedValue([]);
  });

  it('allows dates after the lock date', async () => {
    tx.financeSettings.findFirst.mockResolvedValue({
      lock_date: new Date('2026-01-01'),
    });

    await expect(
      lockFinanceSettingsAndAssertOpen(
        tx as never,
        'tenant-1',
        new Date('2026-02-01'),
      ),
    ).resolves.toEqual(new Date('2026-02-01'));
  });

  it('rejects dates on or before the lock date with FISCAL_PERIOD_LOCKED', async () => {
    tx.financeSettings.findFirst.mockResolvedValue({
      lock_date: new Date('2026-06-30'),
    });

    await expect(
      lockFinanceSettingsAndAssertOpen(
        tx as never,
        'tenant-1',
        new Date('2026-06-01'),
      ),
    ).rejects.toMatchObject({
      response: {
        code: 'FISCAL_PERIOD_LOCKED',
      },
    });
  });

  describe('with a legal entity (AUT-1651)', () => {
    it('uses only the lock date of that entity, not the tenant-wide one', async () => {
      tx.financeSettings.findFirst.mockResolvedValue({
        lock_date: new Date('2026-06-30'),
      });
      tx.legalEntityFinanceSettings.findFirst.mockResolvedValue({
        lock_date: null,
      });

      await expect(
        lockFinanceSettingsAndAssertOpen(
          tx as never,
          'tenant-1',
          new Date('2026-06-01'),
          'le-workshop',
        ),
      ).resolves.toEqual(new Date('2026-06-01'));
      expect(tx.legalEntityFinanceSettings.findFirst).toHaveBeenCalledWith({
        where: { tenant_id: 'tenant-1', legal_entity_id: 'le-workshop' },
        select: { lock_date: true, closing_date: true },
      });
    });

    it('rejects a date in the locked period of that entity', async () => {
      tx.legalEntityFinanceSettings.findFirst.mockResolvedValue({
        lock_date: new Date('2026-06-30'),
      });

      await expect(
        lockFinanceSettingsAndAssertOpen(
          tx as never,
          'tenant-1',
          new Date('2026-06-01'),
          'le-sales',
        ),
      ).rejects.toMatchObject({ response: { code: 'FISCAL_PERIOD_LOCKED' } });
    });
  });

  it('allows any date when lock_date is unset', async () => {
    tx.financeSettings.findFirst.mockResolvedValue({ lock_date: null });

    await expect(
      lockFinanceSettingsAndAssertOpen(
        tx as never,
        'tenant-1',
        new Date('2020-01-01'),
      ),
    ).resolves.toEqual(new Date('2020-01-01'));
  });

  describe('issue day (AUT-3315)', () => {
    const DAY_MS = 24 * 60 * 60 * 1000;

    it('returns the current instant, read after the row lock is held', async () => {
      tx.legalEntityFinanceSettings.findFirst.mockResolvedValue({
        lock_date: new Date(Date.now() - 5 * DAY_MS),
      });
      let lockedAt = 0;
      tx.$queryRaw.mockImplementation(async () => {
        await new Promise((resolve) => setTimeout(resolve, 5));
        lockedAt = Date.now();
        return [];
      });

      const issueDay = await lockFinanceSettingsAndAssertOpen(
        tx as never,
        'tenant-1',
        null,
        'le-1',
      );

      expect(issueDay.getTime()).toBeGreaterThanOrEqual(lockedAt);
    });

    it('rejects when the issue day is locked as well', async () => {
      tx.legalEntityFinanceSettings.findFirst.mockResolvedValue({
        lock_date: new Date(Date.now() + 5 * DAY_MS),
      });

      await expect(
        lockFinanceSettingsAndAssertOpen(tx as never, 'tenant-1', null, 'le-1'),
      ).rejects.toMatchObject({ response: { code: 'FISCAL_PERIOD_LOCKED' } });
    });
  });

  it('rejects a timestamp on the lock day itself (AUT-2225)', async () => {
    tx.financeSettings.findFirst.mockResolvedValue({
      lock_date: new Date('2026-11-30T00:00:00.000Z'),
    });

    await expect(
      lockFinanceSettingsAndAssertOpen(
        tx as never,
        'tenant-1',
        new Date('2026-11-30T10:00:00.000Z'),
      ),
    ).rejects.toMatchObject({ response: { code: 'FISCAL_PERIOD_LOCKED' } });
  });
});

describe('a month in closing (AUT-4900)', () => {
  const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
  /** November is locked, December is in closing. */
  const both = {
    lock_date: day('2026-11-30'),
    closing_date: day('2026-12-31'),
  };
  const database = (row: object, primary: string | null = 'le-1') => ({
    $queryRaw: vi.fn().mockResolvedValue([]),
    financeSettings: {
      findFirst: vi.fn().mockResolvedValue({ lock_date: both.lock_date }),
    },
    legalEntity: {
      findFirst: vi.fn().mockResolvedValue(primary && { id: primary }),
    },
    legalEntityFinanceSettings: { findFirst: vi.fn().mockResolvedValue(row) },
  });
  const book = (row: object, iso: string, entity: string | null = 'le-1') =>
    lockFinanceSettingsAndAssertOpen(
      database(row) as never,
      'tenant-1',
      day(iso),
      entity,
    );
  const refused = (code: string, lockDay: string) => ({
    status: 422,
    response: { code, lockDay },
  });

  it.each(['SALES', 'TECH', 'DEMO'])(
    'refuses %s with FISCAL_PERIOD_IN_CLOSING and the closing day',
    async (role) => {
      await expect(
        asMember(role, () => book(both, '2026-12-31')),
      ).rejects.toMatchObject(
        refused('FISCAL_PERIOD_IN_CLOSING', '2026-12-31'),
      );
      await expect(
        asMember(role, () => book(both, '2027-01-01')),
      ).resolves.toEqual(day('2027-01-01'));
    },
  );

  it.each(['ACCOUNTING', 'ADMIN', 'OWNER'])(
    'lets %s book in the closing month, never in the locked one',
    async (role) => {
      await expect(
        asMember(role, () => book(both, '2026-12-31')),
      ).resolves.toEqual(day('2026-12-31'));
      await expect(
        asMember(role, () => book(both, '2026-11-30')),
      ).rejects.toMatchObject(refused('FISCAL_PERIOD_LOCKED', '2026-11-30'));
    },
  );

  it('names a locked day as locked for everyone, with the lock date', async () => {
    await expect(
      asMember('SALES', () => book(both, '2026-11-15')),
    ).rejects.toMatchObject(refused('FISCAL_PERIOD_LOCKED', '2026-11-30'));
  });

  it('refuses a call without member permissions: job, API key, connector, MCP', async () => {
    const asPrincipal = (user: object) =>
      TenantContextStorage.run(() => {
        TenantContextStorage.setUser(user as never);
        return book(both, '2026-12-31');
      });
    const attempts = [
      book(both, '2026-12-31'),
      asPrincipal({ role: 'worker', servicePrincipal: { kind: 'worker' } }),
      asPrincipal({ role: 'API_KEY', apiKeyId: 'key-1' }),
      // An MCP call runs with the user of the member but never passes the guard of a route.
      asPrincipal({ role: 'OWNER', userId: 'uid-1', tenantId: 'tenant-1' }),
    ];
    for (const attempt of attempts) {
      await expect(attempt).rejects.toMatchObject({
        response: { code: 'FISCAL_PERIOD_IN_CLOSING' },
      });
    }
  });

  it('drops the permissions of a member when the request changes its user', async () => {
    await expect(
      asMember('OWNER', () => {
        TenantContextStorage.setUser({ role: 'worker' } as never);
        return book(both, '2026-12-31');
      }),
    ).rejects.toMatchObject({ response: { code: 'FISCAL_PERIOD_IN_CLOSING' } });
  });

  it('uses the closing date of the primary company for a booking without one', async () => {
    await expect(
      asMember('SALES', () => book(both, '2026-12-31', null)),
    ).rejects.toMatchObject({ response: { code: 'FISCAL_PERIOD_IN_CLOSING' } });
  });

  it.each([null, day('2026-11-30'), day('2026-10-31')])(
    'behaves as before with the closing date %s',
    async (closing_date) => {
      const row = { ...both, closing_date };
      await expect(
        loadFiscalLock(database(row) as never, 'tenant-1', 'le-1'),
      ).resolves.toEqual({ day: both.lock_date, lockDate: both.lock_date });
    },
  );
});
