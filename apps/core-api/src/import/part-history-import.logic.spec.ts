import { describe, expect, it } from 'vitest';
import { ImportRowAction } from '@prisma/client';
import {
  parseImportMonth,
  partMonthKey,
  planPartMonthlyQuantityRow,
  planPartSiteHistoryRow,
  type PartSiteDates,
} from './part-history-import.logic.js';
import { partSiteKey } from './part-site-setting-import.logic.js';

const DATE_MAPPING = {
  part_number: 'Teil',
  site_code: 'Standort',
  last_issue_date: 'Abgang',
  last_receipt_date: 'Zugang',
  first_receipt_date: 'Erster',
};
const MONTH_MAPPING = {
  part_number: 'Teil',
  site_code: 'Standort',
  month: 'Monat',
  quantity: 'Menge',
};
const STORED: PartSiteDates = {
  last_issue_date: '2020-01-02',
  last_receipt_date: '2019-05-06',
  first_receipt_date: '2018-03-04',
};

function baseContext(cutoverDay: string) {
  return {
    partBySku: new Map([
      ['MU-100', { id: 'part-1', unit: 'pcs', deactivated_at: null }],
    ]),
    siteIdByCode: new Map([
      ['MAIN', 'site-1'],
      ['NORD', 'site-2'],
    ]),
    cutoverDayBySite: new Map([
      ['site-1', cutoverDay],
      ['site-2', cutoverDay],
    ]),
    seenInFile: new Map<string, number>(),
  };
}

const datesContext = (stored?: PartSiteDates) => ({
  ...baseContext('2026-11-15'),
  datesByKey: new Map<string, PartSiteDates>(
    stored ? [[partSiteKey('part-1', 'site-1'), stored]] : [],
  ),
});

const monthsContext = (
  cutoverDay = '2026-11-15',
  stored: Record<string, number> = {},
) => ({
  ...baseContext(cutoverDay),
  quantityByKey: new Map(
    Object.entries(stored).map(([month, quantity]) => [
      partMonthKey('part-1', 'site-1', month),
      quantity,
    ]),
  ),
});

const withoutCutover = <T extends { cutoverDayBySite: Map<string, string> }>(
  ctx: T,
): T => ({ ...ctx, cutoverDayBySite: new Map() });

/** A record with exactly the given cells after part and site. */
function planDates(
  cells: Record<string, string>,
  ctx = datesContext(),
  mapping: Record<string, string> = DATE_MAPPING,
  rowNo = 1,
) {
  return planPartSiteHistoryRow(
    rowNo,
    { Teil: 'MU-100', Standort: 'MAIN', ...cells },
    mapping,
    ctx,
  );
}

function planMonth(
  month: string,
  quantity: string,
  ctx = monthsContext(),
  rowNo = 1,
  partSite: Record<string, string> = {},
) {
  return planPartMonthlyQuantityRow(
    rowNo,
    {
      Teil: 'MU-100',
      Standort: 'MAIN',
      Monat: month,
      Menge: quantity,
      ...partSite,
    },
    MONTH_MAPPING,
    ctx,
  );
}

const codes = (row: ReturnType<typeof planDates>) =>
  row.errors.map((issue) => issue.code);

describe('part history import: dates (AUT-4904)', () => {
  it('plans new dates, finding the part regardless of case', () => {
    const row = planDates({
      Teil: 'mu-100',
      Abgang: '14.03.2021',
      Zugang: '2020-11-02',
      Erster: '05.06.2018',
    });
    expect(row).toMatchObject({
      action: ImportRowAction.CREATE,
      entity_id: 'part-1',
      external_id: 'MU-100|MAIN',
      errors: [],
      normalized: {
        external_id: 'MU-100|MAIN',
        part_id: 'part-1',
        site_id: 'site-1',
        last_issue_date: '2021-03-14',
        last_receipt_date: '2020-11-02',
        first_receipt_date: '2018-06-05',
        existing_last_issue_date: null,
        existing_last_receipt_date: null,
        existing_first_receipt_date: null,
      },
    });
  });

  it('keeps the dates of columns that are not mapped or not in the file', () => {
    const onlyIssue = {
      part_number: 'Teil',
      site_code: 'Standort',
      last_issue_date: 'Abgang',
    };
    for (const mapping of [onlyIssue, DATE_MAPPING]) {
      const row = planDates(
        { Abgang: '14.03.2021' },
        datesContext(STORED),
        mapping,
      );
      expect(row).toMatchObject({
        action: ImportRowAction.UPDATE,
        normalized: { ...STORED, last_issue_date: '2021-03-14' },
      });
    }
  });

  it('clears the dates of empty cells', () => {
    const row = planDates(
      { Abgang: '02.01.2020', Zugang: '', Erster: '' },
      datesContext(STORED),
    );
    expect(row).toMatchObject({
      action: ImportRowAction.UPDATE,
      normalized: {
        last_issue_date: '2020-01-02',
        last_receipt_date: null,
        first_receipt_date: null,
        existing_last_receipt_date: '2019-05-06',
      },
    });
  });

  it('removes the stored row when all dates are empty, and skips without one', () => {
    const empty = { Abgang: '', Zugang: '', Erster: '' };
    expect(
      planDates(empty, withoutCutover(datesContext(STORED))),
    ).toMatchObject({
      action: ImportRowAction.UPDATE,
      errors: [],
      normalized: { last_issue_date: null },
    });
    expect(planDates(empty, withoutCutover(datesContext())).action).toBe(
      ImportRowAction.SKIP,
    );
  });

  it('skips equal dates', () => {
    const row = planDates(
      { Abgang: '02.01.2020', Zugang: '06.05.2019', Erster: '04.03.2018' },
      datesContext(STORED),
    );
    expect(row.action).toBe(ImportRowAction.SKIP);
  });

  it('needs at least one date column', () => {
    expect(planDates({}).errors).toEqual([
      expect.objectContaining({
        code: 'IMPORT_VALUE_REQUIRED',
        field: 'last_issue_date',
      }),
    ]);
  });

  it('accepts the cutover day and refuses the day after it', () => {
    expect(planDates({ Abgang: '15.11.2026' }).errors).toEqual([]);
    const row = planDates({ Abgang: '16.11.2026' });
    expect(row.external_id).toBe('MU-100|MAIN');
    expect(row.errors).toEqual([
      expect.objectContaining({
        code: 'IMPORT_PART_HISTORY_AFTER_CUTOVER',
        field: 'last_issue_date',
        params: { last: '15.11.2026' },
      }),
    ]);
  });

  it('refuses a date at a site without a cutover day', () => {
    expect(
      codes(
        planDates({ Abgang: '14.03.2021' }, withoutCutover(datesContext())),
      ),
    ).toEqual(['IMPORT_PART_HISTORY_NO_CUTOVER']);
  });

  it('refuses a first receipt after the last one, also after a kept one', () => {
    expect(
      codes(planDates({ Zugang: '01.02.2020', Erster: '02.02.2020' })),
    ).toEqual(['IMPORT_VALUE_INVALID']);
    expect(
      codes(planDates({ Erster: '07.05.2019' }, datesContext(STORED))),
    ).toEqual(['IMPORT_VALUE_INVALID']);
  });

  it('reports unreadable dates, unknown parts and sites', () => {
    expect(planDates({ Abgang: '31.02.2021' }).errors).toEqual([
      expect.objectContaining({
        code: 'IMPORT_VALUE_INVALID',
        field: 'last_issue_date',
      }),
    ]);
    expect(
      codes(planDates({ Teil: 'XX', Standort: 'XX', Abgang: '14.03.2021' })),
    ).toEqual(['CATALOG_ITEM_NOT_FOUND', 'IMPORT_PART_SITE_UNKNOWN_SITE']);
  });

  it.each(['01.01.0000', '0000-01-01', '01.01.0001', '31.12.1899'])(
    'refuses the placeholder day %s of an old system',
    (raw) => {
      expect(planDates({ Abgang: raw }).errors).toEqual([
        expect.objectContaining({
          code: 'IMPORT_VALUE_INVALID',
          field: 'last_issue_date',
        }),
      ]);
    },
  );

  it('refuses the same part and site again, but not another site', () => {
    const ctx = datesContext();
    const plan = (rowNo: number, cells: Record<string, string> = {}) =>
      codes(
        planDates({ Abgang: '14.03.2021', ...cells }, ctx, DATE_MAPPING, rowNo),
      );
    expect(plan(1)).toEqual([]);
    expect(plan(2, { Teil: 'mu-100' })).toEqual(['IMPORT_PART_SITE_DUPLICATE']);
    expect(plan(3, { Standort: 'NORD' })).toEqual([]);
  });
});

describe('part history import: months (AUT-4904)', () => {
  it.each([
    ['2026-11', '2026-11'],
    ['11/2026', '2026-11'],
    ['1.2026', '2026-01'],
    ['2026-11-30', '2026-11'],
    ['30.11.2026', '2026-11'],
    ['13/2026', null],
    ['31.11.2026', null],
    ['11/26', null],
    ['01/1900', '1900-01'],
    ['12/1899', null],
    ['01/0000', null],
    ['0000-01', null],
    ['01.01.0000', null],
    ['November', null],
    ['', null],
  ])('reads the month %s as %s', (raw, expected) => {
    expect(parseImportMonth(raw)).toBe(expected);
  });

  it('plans a new month', () => {
    expect(planMonth('10/2026', '12,5')).toMatchObject({
      action: ImportRowAction.CREATE,
      entity_id: 'part-1',
      external_id: 'MU-100|MAIN|2026-10',
      errors: [],
      normalized: {
        part_id: 'part-1',
        site_id: 'site-1',
        month: '2026-10',
        quantity: 12.5,
        existing_quantity: null,
      },
    });
  });

  it.each([
    ['-3', -3],
    ['0', 0],
    ['-0', 0],
  ])('accepts the quantity %s', (raw, expected) => {
    expect(planMonth('10/2026', raw).normalized?.quantity).toBe(expected);
  });

  it.each(['viel', '1000001', '-1000001', '1,2345'])(
    'refuses the quantity %s',
    (raw) => {
      expect(planMonth('10/2026', raw).errors).toEqual([
        expect.objectContaining({
          code: 'IMPORT_VALUE_INVALID',
          field: 'quantity',
        }),
      ]);
    },
  );

  it('replaces another quantity and skips the same one', () => {
    const ctx = () => monthsContext('2026-11-15', { '2026-10': 5 });
    expect(planMonth('10/2026', '7', ctx())).toMatchObject({
      action: ImportRowAction.UPDATE,
      normalized: { quantity: 7, existing_quantity: 5 },
    });
    expect(planMonth('10/2026', '5', ctx()).action).toBe(ImportRowAction.SKIP);
  });

  it('refuses the month of a cutover on the first day, and accepts it later in the month', () => {
    const first = '2026-11-01';
    expect(planMonth('10/2026', '1', monthsContext(first)).errors).toEqual([]);
    const refused = planMonth('11/2026', '1', monthsContext(first));
    expect(refused.external_id).toBe('MU-100|MAIN|2026-11');
    expect(refused.errors).toEqual([
      expect.objectContaining({
        code: 'IMPORT_PART_HISTORY_AFTER_CUTOVER',
        field: 'month',
        params: { last: '10/2026' },
      }),
    ]);
    expect(planMonth('11/2026', '1').errors).toEqual([]);
    expect(codes(planMonth('12/2026', '1'))).toEqual([
      'IMPORT_PART_HISTORY_AFTER_CUTOVER',
    ]);
  });

  it('accepts 36 months and refuses the one before', () => {
    expect(planMonth('12/2023', '1').errors).toEqual([]);
    expect(planMonth('11/2023', '1').errors).toEqual([
      expect.objectContaining({
        code: 'IMPORT_PART_MONTH_TOO_OLD',
        params: { first: '12/2023' },
      }),
    ]);
  });

  it('refuses a month at a site without a cutover day', () => {
    expect(
      codes(planMonth('10/2026', '1', withoutCutover(monthsContext()))),
    ).toEqual(['IMPORT_PART_HISTORY_NO_CUTOVER']);
  });

  it.each(['10/2026', '01/2010', '12/2030'])(
    'removes the stored month %s, also outside the limits',
    (raw) => {
      const [month, year] = raw.split('/');
      const ctx = withoutCutover(
        monthsContext(undefined, { [`${year}-${month}`]: 5 }),
      );
      expect(planMonth(raw, 'Löschen', ctx)).toMatchObject({
        action: ImportRowAction.UPDATE,
        errors: [],
        normalized: { quantity: null, existing_quantity: 5 },
      });
    },
  );

  it('skips a removal when nothing is stored', () => {
    expect(planMonth('10/2026', 'delete').action).toBe(ImportRowAction.SKIP);
  });

  it('reports empty cells and unreadable months', () => {
    expect(codes(planMonth('', ''))).toEqual([
      'IMPORT_VALUE_REQUIRED',
      'IMPORT_VALUE_REQUIRED',
    ]);
    const unreadable = planMonth('Herbst', '1');
    expect(unreadable.external_id).toBeNull();
    expect(codes(unreadable)).toEqual(['IMPORT_VALUE_INVALID']);
    expect(codes(planMonth('0000-01', 'löschen'))).toEqual([
      'IMPORT_VALUE_INVALID',
    ]);
  });

  it('refuses the same month again in any spelling, but not another one', () => {
    const ctx = monthsContext();
    expect(planMonth('10/2026', '1', ctx, 1).errors).toEqual([]);
    expect(
      codes(planMonth('2026-10', '2', ctx, 2, { Teil: 'mu-100' })),
    ).toEqual(['IMPORT_PART_MONTH_DUPLICATE']);
    expect(planMonth('09/2026', '2', ctx, 3).errors).toEqual([]);
  });
});
