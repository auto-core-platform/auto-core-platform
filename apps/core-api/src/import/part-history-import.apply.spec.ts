import { describe, expect, it, vi } from 'vitest';
import { ImportRowAction, Prisma } from '@prisma/client';
import { ApplyRowStaleError } from './import-apply.errors.js';
import type { ImportApplyRow } from './import-type-handler.js';
import {
  applyPartMonthlyQuantityRow,
  applyPartSiteHistoryRow,
} from './part-history-import.apply.js';

const KEY = {
  tenant_id: 'tenant-1',
  site_id: 'site-1',
  catalog_item_id: 'part-1',
};
const MONTH_KEY = { ...KEY, month: new Date('2026-10-01T00:00:00.000Z') };
const day = (value: string) => new Date(`${value}T00:00:00.000Z`);

const DATES = {
  part_id: 'part-1',
  site_id: 'site-1',
  last_issue_date: '2021-03-14',
  last_receipt_date: null,
  first_receipt_date: '2018-06-05',
  existing_last_issue_date: null,
  existing_last_receipt_date: null,
  existing_first_receipt_date: null,
};
const STORED_DATES = {
  last_issue_date: day('2020-01-02'),
  last_receipt_date: null,
  first_receipt_date: null,
};
const MONTH = {
  part_id: 'part-1',
  site_id: 'site-1',
  month: '2026-10',
  quantity: -3,
  existing_quantity: null,
};

type Payload = Record<string, string | number | null>;

function table(stored: object | null) {
  return {
    findFirst: vi.fn().mockResolvedValue(stored),
    upsert: vi.fn().mockResolvedValue({}),
    deleteMany: vi.fn().mockResolvedValue({ count: 1 }),
  };
}

function setup(stored: { dates?: object; quantity?: number } = {}) {
  const tx = {
    catalogItem: { findFirst: vi.fn().mockResolvedValue({ id: 'part-1' }) },
    site: { findFirst: vi.fn().mockResolvedValue({ id: 'site-1' }) },
    catalogItemSiteHistory: table(stored.dates ?? null),
    catalogItemMonthlyHistory: table(
      stored.quantity === undefined
        ? null
        : { quantity: new Prisma.Decimal(stored.quantity) },
    ),
  };
  const row = (normalized: Payload): ImportApplyRow => ({
    row_no: 1,
    action: ImportRowAction.CREATE,
    entity_id: 'part-1',
    external_id: 'MU-100|MAIN',
    normalized_json: normalized,
  });
  return {
    tx,
    dates: (changes: Payload = {}) =>
      applyPartSiteHistoryRow(
        tx as never,
        'tenant-1',
        row({ ...DATES, ...changes }),
      ),
    month: (changes: Payload = {}) =>
      applyPartMonthlyQuantityRow(
        tx as never,
        'tenant-1',
        row({ ...MONTH, ...changes }),
      ),
    expectNothingWritten: () => {
      for (const { upsert, deleteMany } of [
        tx.catalogItemSiteHistory,
        tx.catalogItemMonthlyHistory,
      ]) {
        expect(upsert).not.toHaveBeenCalled();
        expect(deleteMany).not.toHaveBeenCalled();
      }
    },
  };
}

describe('applyPartSiteHistoryRow (AUT-4904)', () => {
  const values = {
    last_issue_date: day('2021-03-14'),
    last_receipt_date: null,
    first_receipt_date: day('2018-06-05'),
  };

  it('writes new dates', async () => {
    const { tx, dates } = setup();
    await dates();
    expect(tx.catalogItemSiteHistory.upsert).toHaveBeenCalledWith({
      where: { tenant_id_site_id_catalog_item_id: KEY },
      create: { ...KEY, ...values },
      update: values,
    });
  });

  it('replaces the previewed dates, and removes them without a new one', async () => {
    const replace = setup({ dates: STORED_DATES });
    await replace.dates({ existing_last_issue_date: '2020-01-02' });
    expect(replace.tx.catalogItemSiteHistory.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ update: values }),
    );

    const remove = setup({ dates: STORED_DATES });
    await remove.dates({
      last_issue_date: null,
      first_receipt_date: null,
      existing_last_issue_date: '2020-01-02',
    });
    expect(remove.tx.catalogItemSiteHistory.deleteMany).toHaveBeenCalledWith({
      where: KEY,
    });
    expect(remove.tx.catalogItemSiteHistory.upsert).not.toHaveBeenCalled();
  });

  it('writes nothing when the dates are already the planned ones', async () => {
    const { dates, expectNothingWritten } = setup({ dates: values });
    await dates();
    expectNothingWritten();
  });

  it('turns dates changed since the preview into a stale row', async () => {
    const { dates, expectNothingWritten } = setup({ dates: STORED_DATES });
    await expect(dates()).rejects.toBeInstanceOf(ApplyRowStaleError);
    expectNothingWritten();
  });
});

describe('applyPartMonthlyQuantityRow (AUT-4904)', () => {
  it('writes a new month', async () => {
    const { tx, month } = setup();
    await month();
    expect(tx.catalogItemMonthlyHistory.upsert).toHaveBeenCalledWith({
      where: { tenant_id_site_id_catalog_item_id_month: MONTH_KEY },
      create: { ...MONTH_KEY, quantity: -3 },
      update: { quantity: -3 },
    });
  });

  it('replaces and removes the previewed quantity', async () => {
    const replace = setup({ quantity: 5 });
    await replace.month({ existing_quantity: 5 });
    expect(replace.tx.catalogItemMonthlyHistory.upsert).toHaveBeenCalledTimes(
      1,
    );

    const remove = setup({ quantity: 5 });
    await remove.month({ quantity: null, existing_quantity: 5 });
    expect(remove.tx.catalogItemMonthlyHistory.deleteMany).toHaveBeenCalledWith(
      { where: MONTH_KEY },
    );
    expect(remove.tx.catalogItemMonthlyHistory.upsert).not.toHaveBeenCalled();
  });

  it('writes nothing for the same quantity and refuses a changed one', async () => {
    const same = setup({ quantity: -3 });
    await same.month();
    same.expectNothingWritten();

    const changed = setup({ quantity: 8 });
    await expect(
      changed.month({ existing_quantity: 5 }),
    ).rejects.toBeInstanceOf(ApplyRowStaleError);
    changed.expectNothingWritten();
  });

  it('turns a missing part or an inactive site into a stale row', async () => {
    for (const missing of ['catalogItem', 'site'] as const) {
      const { tx, dates, month, expectNothingWritten } = setup();
      tx[missing].findFirst.mockResolvedValue(null);
      await expect(dates()).rejects.toBeInstanceOf(ApplyRowStaleError);
      await expect(month()).rejects.toBeInstanceOf(ApplyRowStaleError);
      expectNothingWritten();
    }
  });
});
