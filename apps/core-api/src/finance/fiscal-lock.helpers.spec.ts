import { UnprocessableEntityException } from '@nestjs/common';
import {
  isInLockedFiscalPeriod,
  lockFinanceSettingsAndAssertOpen,
} from './fiscal-lock.helpers.js';

describe('isInLockedFiscalPeriod (AUT-2225)', () => {
  const lock = new Date('2026-11-30T00:00:00.000Z');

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
    $queryRaw: jest.fn(),
    financeSettings: {
      findFirst: jest.fn(),
    },
    legalEntityFinanceSettings: {
      findFirst: jest.fn(),
    },
  };

  beforeEach(() => {
    jest.clearAllMocks();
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
        select: { lock_date: true },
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
