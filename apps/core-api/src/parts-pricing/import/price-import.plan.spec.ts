import { describe, expect, it } from 'vitest';
import {
  readPriceImportFile,
  type PriceImportIssue,
} from './price-import.files.js';
import { planPriceImport, type PriceImportRefs } from './price-import.plan.js';

const TODAY = '2030-06-15';

function refs(overrides: Partial<PriceImportRefs> = {}): PriceImportRefs {
  return {
    brands: new Map([['bosch', 7]]),
    revenueGroups: new Map(),
    partGroups: new Map(),
    priceLists: new Map(),
    groups: new Map(),
    parts: new Map([['p-1', 'part-id-1']]),
    customers: new Map([['c-1', 'customer-id-1']]),
    ...overrides,
  };
}

const csv = (...lines: string[]) => Buffer.from(lines.join('\n'));

function tables(files: Record<string, Buffer>) {
  const issues: PriceImportIssue[] = [];
  return Object.fromEntries(
    Object.entries(files).map(([file, buffer]) => [
      file,
      readPriceImportFile(file as 'parts', buffer, issues),
    ]),
  );
}

const GROUPS = csv('external_id;code;name;is_default', 'g1;B;Trade;ja');
const RULE_HEADER =
  'group_external_id;sequence;name;brand;basis;markup_percent;discount_percent;valid_from;valid_to;range_basis;range_min;range_max';

describe('planPriceImport', () => {
  it('takes over groups, rules with German numbers and the customer assignment', () => {
    const plan = planPriceImport(
      tables({
        parts_price_groups: GROUPS,
        parts_price_rules: csv(
          RULE_HEADER,
          'g1;10;Bosch;Bosch;sales_price;0;12,5;;;;;',
        ),
        customers: csv(
          'external_id;parts_price_group_code;show_parts_discount',
          'c-1;B;nein',
        ),
      }),
      refs(),
      TODAY,
    );

    expect(plan.issues).toEqual([]);
    expect(plan.rules.get('b')).toEqual([
      expect.objectContaining({
        brand_id: 7,
        basis: 'SALES_PRICE',
        discount_percent: 12.5,
      }),
    ]);
    expect(plan.customerAssignments).toEqual([
      { customerId: 'customer-id-1', groupCode: 'b', showDiscount: false },
    ]);
  });

  it.each([
    ['g1;10;R;Unknown;SALES_PRICE;0;0;;;;;', 'UNKNOWN_BRAND'],
    ['g2;10;R;;SALES_PRICE;0;0;;;;;', 'UNKNOWN_GROUP'],
    ['g1;10;R;;SALES_PRICE;-5;0;;;;;', 'INVALID_NUMBER'],
    ['g1;10;R;;PRICE_LIST;0;0;;;;;', 'UNSUPPORTED_RULE'],
    ['g1;10;R;;SALES_PRICE;0;0;;;;100;', 'UNSUPPORTED_RULE'],
    ['g1;10;R;;SALES_PRICE;0;0;31.02.2030;;;;', 'INVALID_DATE'],
  ])('reports row %s as %s and keeps no rule', (row, code) => {
    const plan = planPriceImport(
      tables({
        parts_price_groups: GROUPS,
        parts_price_rules: csv(RULE_HEADER, row),
      }),
      refs(),
      TODAY,
    );

    expect(plan.issues).toEqual([
      expect.objectContaining({
        file: 'parts_price_rules',
        row: 2,
        reason: code,
      }),
    ]);
    expect([...plan.rules.values()].flat()).toEqual([]);
  });

  it('reports and skips an expired rule without an error', () => {
    const plan = planPriceImport(
      tables({
        parts_price_groups: GROUPS,
        parts_price_rules: csv(
          RULE_HEADER,
          'g1;10;Old;;SALES_PRICE;0;5;;2030-06-14;;;',
          'g1;20;Today;;SALES_PRICE;0;5;;2030-06-15;;;',
        ),
      }),
      refs(),
      TODAY,
    );

    expect(plan.issues).toEqual([]);
    expect(plan.expired).toEqual([expect.objectContaining({ value: 'Old' })]);
    expect(plan.rules.get('b')?.map((rule) => rule.name)).toEqual(['Today']);
  });

  it('reports a duplicate sequence, a missing column and an unknown part', () => {
    const issues: PriceImportIssue[] = [];
    readPriceImportFile('parts', csv('external_id', 'p-1'), issues);
    const plan = planPriceImport(
      tables({
        parts_price_groups: GROUPS,
        parts_price_rules: csv(
          RULE_HEADER,
          'g1;10;A;;SALES_PRICE;0;5;;;;;',
          'g1;10;B;;SALES_PRICE;0;5;;;;;',
        ),
        parts_groups: csv('code;name', 'BRAKE;Brakes'),
        parts: csv('external_id;part_group_code', 'p-9;BRAKE'),
      }),
      refs(),
      TODAY,
      issues,
    );

    expect(plan.issues.map((issue) => issue.reason)).toEqual([
      'MISSING_COLUMN',
      'DUPLICATE',
      'UNKNOWN_PART',
    ]);
  });

  it('leaves the default group alone when the cell is empty (AUT-4354)', () => {
    const plan = planPriceImport(
      tables({
        parts_price_groups: csv('external_id;code;name', 'g1;B;Trade'),
      }),
      refs(),
      TODAY,
    );

    expect(plan.groups).toEqual([
      expect.objectContaining({ code: 'B', isDefault: null }),
    ]);
  });

  it('reports a second default group as a row error', () => {
    const plan = planPriceImport(
      tables({
        parts_price_groups: csv(
          'external_id;code;name;is_default',
          'g1;A;Retail;ja',
          'g2;B;Trade;ja',
        ),
      }),
      refs(),
      TODAY,
    );

    expect(plan.issues).toEqual([
      expect.objectContaining({ row: 3, reason: 'DUPLICATE' }),
    ]);
  });

  it.each(['0', '0,001', '100000000'])(
    'reports the list price %s as an invalid number',
    (price) => {
      const plan = planPriceImport(
        tables({
          parts_price_lists: csv('code;name', 'L;List'),
          parts_price_list_items: csv(
            'price_list_external_id;part_external_id;price;valid_from',
            `L;p-1;${price};01.01.2030`,
          ),
        }),
        refs(),
        TODAY,
      );

      expect(plan.listPrices).toEqual([]);
      expect(plan.issues).toEqual([
        expect.objectContaining({ reason: 'INVALID_NUMBER' }),
      ]);
    },
  );
});
