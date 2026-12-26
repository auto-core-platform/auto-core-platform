import type { PartsPriceBasis, PartsPriceRangeBasis } from '@prisma/client';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import {
  parseImportAmount,
  toIsoDayText,
} from '../../import/import-german-values.js';
import { PriceRuleDto } from '../dto/price-group.dto.js';
import { ruleIsInvalid } from '../rule-checks.js';
import type {
  PriceImportFile,
  PriceImportIssue,
  PriceImportIssueCode,
  PriceImportRow,
  PriceImportTables,
} from './price-import.files.js';

/**
 * AUT-4354: turns the files into what to write, without writing. A row that cannot be taken over is an issue;
 * a condition is never dropped, because the rule would then match more parts.
 */

export type PriceImportRefs = {
  /** Lower-cased code or name → id of what is already stored. */
  brands: Map<string, number>;
  revenueGroups: Map<string, number>;
  partGroups: Map<string, string>;
  priceLists: Map<string, string>;
  groups: Map<string, string>;
  /** Imported external id (or SKU for parts) → id. */
  parts: Map<string, string>;
  customers: Map<string, string>;
};

export type NamedRow = { code: string; name: string };

export type PlannedRule = Omit<
  PriceRuleDto,
  'parts_group_id' | 'price_list_id' | 'id'
> & { part_group_code: string | null; price_list_code: string | null };

export type PriceImportPlan = {
  partGroups: NamedRow[];
  priceLists: NamedRow[];
  /** `isDefault` null = the cell was empty: the stored flag stays. */
  groups: (NamedRow & { isDefault: boolean | null })[];
  /** Group code → its whole new rule list. */
  rules: Map<string, PlannedRule[]>;
  listPrices: {
    listCode: string;
    partId: string;
    price: number;
    validFrom: string;
  }[];
  partAssignments: { partId: string; partGroupCode: string }[];
  customerAssignments: {
    customerId: string;
    groupCode: string | null;
    showDiscount: boolean | null;
  }[];
  issues: PriceImportIssue[];
  expired: PriceImportIssue[];
};

export const key = (value: string) => value.trim().toLowerCase();

type Context = {
  refs: PriceImportRefs;
  plan: PriceImportPlan;
  /** Codes known after the import: stored ones and the ones in the files. */
  partGroupCodes: Set<string>;
  priceListCodes: Set<string>;
  /** `external_id` or code of a price list → code. */
  priceListByRef: Map<string, string>;
  groupByRef: Map<string, string>;
  groupCodes: Set<string>;
  today: string;
};

class RowError extends Error {
  constructor(
    readonly reason: PriceImportIssueCode,
    readonly value: string,
  ) {
    super(reason);
  }
}

/** Runs `take` for every row; a `RowError` becomes an issue of that row. */
function eachRow(
  ctx: Context,
  file: PriceImportFile,
  rows: PriceImportRow[] | undefined,
  take: (cells: Record<string, string>, line: number) => void,
): void {
  for (const row of rows ?? []) {
    try {
      take(row.cells, row.line);
    } catch (error) {
      if (!(error instanceof RowError)) throw error;
      ctx.plan.issues.push({
        file,
        row: row.line,
        reason: error.reason,
        value: error.value,
      });
    }
  }
}

function required(cells: Record<string, string>, column: string): string {
  const value = cells[column] ?? '';
  if (!value) throw new RowError('MISSING_VALUE', column);
  return value;
}

function amount(raw: string | undefined): number | null {
  if (!raw) return null;
  const value = parseImportAmount(raw);
  if (value === null) throw new RowError('INVALID_NUMBER', raw);
  return value;
}

/** What `DECIMAL(10,2)` takes, above zero: 0 would count as "no list price". */
function listPrice(raw: string): number {
  const value = amount(raw)!;
  const stored = Math.round(value * 100) / 100;
  if (stored <= 0 || stored > 99_999_999.99) {
    throw new RowError('INVALID_NUMBER', raw);
  }
  return value;
}

function isoDay(raw: string | undefined): string | null {
  if (!raw) return null;
  const value = toIsoDayText(raw);
  const date = new Date(`${value}T00:00:00.000Z`);
  if (
    Number.isNaN(date.getTime()) ||
    date.toISOString().slice(0, 10) !== value
  ) {
    throw new RowError('INVALID_DATE', raw);
  }
  return value;
}

function yes(raw: string | undefined): boolean | null {
  if (!raw) return null;
  return ['1', 'true', 'yes', 'ja', 'x'].includes(key(raw));
}

function known<T>(
  map: Map<string, T>,
  raw: string,
  reason: PriceImportIssueCode,
): T {
  const found = map.get(key(raw));
  if (found === undefined) throw new RowError(reason, raw);
  return found;
}

function knownCode(
  codes: Set<string>,
  raw: string,
  reason: PriceImportIssueCode,
): string {
  if (!codes.has(key(raw))) throw new RowError(reason, raw);
  return key(raw);
}

function unique(seen: Set<string>, value: string): void {
  if (seen.has(key(value))) throw new RowError('DUPLICATE', value);
  seen.add(key(value));
}

function namedRow(cells: Record<string, string>, seen: Set<string>): NamedRow {
  const code = required(cells, 'code');
  unique(seen, code);
  const name = required(cells, 'name');
  if (code.length > 40) throw new RowError('INVALID_NUMBER', code);
  return { code, name: name.slice(0, 120) };
}

function planNamed(ctx: Context, tables: PriceImportTables): void {
  const partCodes = new Set<string>();
  eachRow(ctx, 'parts_groups', tables.parts_groups, (cells) => {
    const row = namedRow(cells, partCodes);
    ctx.plan.partGroups.push(row);
    ctx.partGroupCodes.add(key(row.code));
  });
  const listCodes = new Set<string>();
  eachRow(ctx, 'parts_price_lists', tables.parts_price_lists, (cells) => {
    const row = namedRow(cells, listCodes);
    ctx.plan.priceLists.push(row);
    ctx.priceListCodes.add(key(row.code));
    ctx.priceListByRef.set(key(cells.external_id || row.code), key(row.code));
  });
  const groupCodes = new Set<string>();
  const defaults = new Set<string>();
  eachRow(ctx, 'parts_price_groups', tables.parts_price_groups, (cells) => {
    const externalId = required(cells, 'external_id');
    const row = namedRow(cells, groupCodes);
    const isDefault = yes(cells.is_default);
    // Only one group is the default.
    if (isDefault) unique(defaults, 'default');
    ctx.plan.groups.push({ ...row, isDefault });
    ctx.groupByRef.set(key(externalId), key(row.code));
    ctx.groupCodes.add(key(row.code));
  });
}

function priceListCode(ctx: Context, raw: string): string {
  return (
    ctx.priceListByRef.get(key(raw)) ??
    knownCode(ctx.priceListCodes, raw, 'UNKNOWN_PRICE_LIST')
  );
}

function ruleConditions(ctx: Context, cells: Record<string, string>) {
  return {
    brand_id: cells.brand
      ? known(ctx.refs.brands, cells.brand, 'UNKNOWN_BRAND')
      : null,
    part_group_code: cells.part_group_code
      ? knownCode(
          ctx.partGroupCodes,
          cells.part_group_code,
          'UNKNOWN_PART_GROUP',
        )
      : null,
    revenue_group_id: cells.revenue_group_code
      ? known(
          ctx.refs.revenueGroups,
          cells.revenue_group_code,
          'UNKNOWN_REVENUE_GROUP',
        )
      : null,
  };
}

function ruleRange(cells: Record<string, string>) {
  return {
    range_basis: (cells.range_basis?.toUpperCase() ||
      null) as PartsPriceRangeBasis | null,
    range_min: amount(cells.range_min),
    range_max: amount(cells.range_max),
    valid_from: isoDay(cells.valid_from),
    valid_to: isoDay(cells.valid_to),
  };
}

function toRule(ctx: Context, cells: Record<string, string>): PlannedRule {
  const { part_group_code, ...conditions } = ruleConditions(ctx, cells);
  const listRef = cells.price_list_code;
  const listCode = listRef ? priceListCode(ctx, listRef) : null;
  const rule = plainToInstance(PriceRuleDto, {
    ...conditions,
    ...ruleRange(cells),
    sequence: amount(required(cells, 'sequence')),
    name: required(cells, 'name'),
    basis: required(cells, 'basis').toUpperCase() as PartsPriceBasis,
    markup_percent: amount(cells.markup_percent) ?? 0,
    discount_percent: amount(cells.discount_percent) ?? 0,
  });
  // The list is a code here; a placeholder id stands for it in the shared checks.
  const checked = plainToInstance(PriceRuleDto, {
    ...rule,
    price_list_id: listCode ? '00000000-0000-4000-8000-000000000000' : null,
  });
  if (validateSync(checked).length > 0 || ruleIsInvalid(checked)) {
    throw new RowError('UNSUPPORTED_RULE', rule.name);
  }
  return { ...rule, part_group_code, price_list_code: listCode };
}

function planRules(ctx: Context, rows: PriceImportRow[] | undefined): void {
  const sequences = new Set<string>();
  eachRow(ctx, 'parts_price_rules', rows, (cells, line) => {
    const ref = required(cells, 'group_external_id');
    const groupCode =
      ctx.groupByRef.get(key(ref)) ??
      knownCode(ctx.groupCodes, ref, 'UNKNOWN_GROUP');
    const list = ctx.plan.rules.get(groupCode) ?? [];
    ctx.plan.rules.set(groupCode, list);
    const rule = toRule(ctx, cells);
    if (rule.valid_to && rule.valid_to < ctx.today) {
      ctx.plan.expired.push({
        file: 'parts_price_rules',
        row: line,
        reason: 'EXPIRED_RULE',
        value: rule.name,
      });
      return;
    }
    unique(sequences, `${groupCode}#${rule.sequence}`);
    list.push(rule);
  });
}

function planLinks(ctx: Context, tables: PriceImportTables): void {
  eachRow(
    ctx,
    'parts_price_list_items',
    tables.parts_price_list_items,
    (cells) => {
      const price = listPrice(required(cells, 'price'));
      ctx.plan.listPrices.push({
        listCode: priceListCode(ctx, required(cells, 'price_list_external_id')),
        partId: known(
          ctx.refs.parts,
          required(cells, 'part_external_id'),
          'UNKNOWN_PART',
        ),
        price,
        validFrom: isoDay(required(cells, 'valid_from'))!,
      });
    },
  );
  eachRow(ctx, 'parts', tables.parts, (cells) => {
    if (!cells.part_group_code) return;
    ctx.plan.partAssignments.push({
      partId: known(
        ctx.refs.parts,
        required(cells, 'external_id'),
        'UNKNOWN_PART',
      ),
      partGroupCode: knownCode(
        ctx.partGroupCodes,
        cells.part_group_code,
        'UNKNOWN_PART_GROUP',
      ),
    });
  });
  eachRow(ctx, 'customers', tables.customers, (cells) => {
    const code = cells.parts_price_group_code;
    const showDiscount = yes(cells.show_parts_discount);
    if (!code && showDiscount === null) return;
    ctx.plan.customerAssignments.push({
      customerId: known(
        ctx.refs.customers,
        required(cells, 'external_id'),
        'UNKNOWN_CUSTOMER',
      ),
      groupCode: code ? knownCode(ctx.groupCodes, code, 'UNKNOWN_GROUP') : null,
      showDiscount,
    });
  });
}

export function planPriceImport(
  tables: PriceImportTables,
  refs: PriceImportRefs,
  today: string,
  fileIssues: PriceImportIssue[] = [],
): PriceImportPlan {
  const ctx: Context = {
    refs,
    today,
    plan: {
      partGroups: [],
      priceLists: [],
      groups: [],
      rules: new Map(),
      listPrices: [],
      partAssignments: [],
      customerAssignments: [],
      issues: [...fileIssues],
      expired: [],
    },
    partGroupCodes: new Set(refs.partGroups.keys()),
    priceListCodes: new Set(refs.priceLists.keys()),
    priceListByRef: new Map(),
    groupByRef: new Map(),
    groupCodes: new Set(refs.groups.keys()),
  };
  planNamed(ctx, tables);
  planRules(ctx, tables.parts_price_rules);
  planLinks(ctx, tables);
  return ctx.plan;
}
