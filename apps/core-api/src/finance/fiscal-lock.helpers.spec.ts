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

  describe('fallback date (AUT-3314)', () => {
    const draftDay = new Date('2026-11-28T12:00:00.000Z');
    const issueDay = new Date('2026-12-20T12:00:00.000Z');

    it('returns the issue day when the draft date is locked and the issue day is open', async () => {
      tx.legalEntityFinanceSettings.findFirst.mockResolvedValue({
        lock_date: new Date('2026-11-30'),
      });

      await expect(
        lockFinanceSettingsAndAssertOpen(
          tx as never,
          'tenant-1',
          draftDay,
          'le-1',
          issueDay,
        ),
      ).resolves.toBe(issueDay);
    });

    it('keeps an open draft date', async () => {
      tx.legalEntityFinanceSettings.findFirst.mockResolvedValue({
        lock_date: new Date('2026-11-30'),
      });

      await expect(
        lockFinanceSettingsAndAssertOpen(
          tx as never,
          'tenant-1',
          new Date('2026-12-05T12:00:00.000Z'),
          'le-1',
          issueDay,
        ),
      ).resolves.toEqual(new Date('2026-12-05T12:00:00.000Z'));
    });

    it('does not bypass the lock when the issue day is locked as well', async () => {
      tx.legalEntityFinanceSettings.findFirst.mockResolvedValue({
        lock_date: new Date('2026-12-31'),
      });

      await expect(
        lockFinanceSettingsAndAssertOpen(
          tx as never,
          'tenant-1',
          draftDay,
          'le-1',
          issueDay,
        ),
      ).rejects.toMatchObject({ response: { code: 'FISCAL_PERIOD_LOCKED' } });
    });

    it('still rejects a locked date without a fallback', async () => {
      tx.legalEntityFinanceSettings.findFirst.mockResolvedValue({
        lock_date: new Date('2026-11-30'),
      });

      await expect(
        lockFinanceSettingsAndAssertOpen(
          tx as never,
          'tenant-1',
          draftDay,
          'le-1',
        ),
      ).rejects.toMatchObject({ response: { code: 'FISCAL_PERIOD_LOCKED' } });
    });
  });

  it('locks the finance settings row before reading lock_date', async () => {
    tx.financeSettings.findFirst.mockResolvedValue({ lock_date: null });

    await lockFinanceSettingsAndAssertOpen(
      tx as never,
      'tenant-1',
      new Date('2026-06-01'),
    );

    expect(tx.$queryRaw).toHaveBeenCalled();
    expect(tx.financeSettings.findFirst).toHaveBeenCalled();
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
