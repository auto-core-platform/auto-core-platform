import { UnprocessableEntityException } from '@nestjs/common';
import {
  CustomFieldEntity,
  CustomFieldType,
  ImportEntityType,
} from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';
import { importColumnKeys, type ParsedCsv } from './csv-parse.util.js';
import { IMPORT_ERROR_CODES } from './import.constants.js';
import { extractCustomFieldMappings } from './import-custom-fields.util.js';
import type { ImportJobOptions } from './import.types.js';
import { parseGermanNumber } from './number-parse.util.js';

/** The number columns of each import type, read as German numbers. */
const NUMBER_FIELDS: Partial<Record<ImportEntityType, readonly string[]>> = {
  SUPPLIER_PRICE_LIST: ['cost_price', 'rrp'],
  PART: ['cost_price', 'retail_price', 'core_charge_net'],
  PART_SITE_SETTING: ['min_stock', 'refill_to'],
  PART_SITE_MONTHLY_QUANTITY: ['quantity'],
  LABOR_OPERATION: [
    'standard_aw',
    'hourly_rate',
    'internal_cost',
    'fixed_price_net',
  ],
  LABOR_STANDARD_TIME: ['standard_aw'],
  LABOR_PRICE_GROUP: ['hourly_rate'],
  LABOR_PACKAGE: ['fixed_price_net', 'quantity', 'unit_price'],
  STOCK_OPENING_BALANCE: ['quantity', 'unit_cost'],
  VEHICLE_STOCK_OPENING: ['purchase_price'],
  VEHICLE_STOCK_OPENING_COST: ['amount'],
};

const CUSTOM_FIELD_ENTITIES: Partial<
  Record<ImportEntityType, CustomFieldEntity>
> = {
  CUSTOMER: CustomFieldEntity.CUSTOMER,
  VEHICLE: CustomFieldEntity.VEHICLE,
};

/** "1.200": one dot and three digits after it can be 1200 or 1,2. */
const AMBIGUOUS_VALUE = /^[+-]?[1-9]\d{0,2}\.\d{3}$/;

type NumberColumn = {
  field: string;
  header: string;
  index: number;
};

type ColumnEvidence = NumberColumn & {
  decimalComma: boolean;
  decimalDot: boolean;
  ambiguousValue: string | null;
};

function compact(raw: string | undefined): string {
  return (raw ?? '').replace(/\s+/g, '');
}

function numberColumns(
  fields: readonly string[],
  mapping: Record<string, string>,
  headers: string[],
  columnOffset = 0,
): NumberColumn[] {
  // A repeated heading is mapped by its position, so look the column up by that name too.
  const columnKeys = importColumnKeys(headers, columnOffset);
  return fields.flatMap((field) => {
    const header = mapping[field] || field;
    const index = headers.includes(header)
      ? headers.indexOf(header)
      : columnKeys.indexOf(header);
    return index < 0 ? [] : [{ field, header, index }];
  });
}

/** Records what one cell says about the number format of its column. */
function readCell(column: ColumnEvidence, raw: string | undefined): void {
  const value = compact(raw);
  if (parseGermanNumber(value) === null) return;
  if (AMBIGUOUS_VALUE.test(value)) {
    column.ambiguousValue ??= value;
    return;
  }
  const comma = value.lastIndexOf(',');
  const dot = value.lastIndexOf('.');
  if (comma > dot || value.indexOf('.') !== dot) column.decimalComma = true;
  else if (dot >= 0) column.decimalDot = true;
}

/**
 * The column decides; a column without evidence follows the rest of the file.
 * A decimal comma anywhere in the file rules out reading "1.200" as 1,2 without asking.
 */
function readingOf(
  column: ColumnEvidence,
  all: ColumnEvidence[],
): 'thousands' | 'decimal' | null {
  if (column.decimalComma && !column.decimalDot) return 'thousands';
  const comma = all.some((other) => other.decimalComma);
  const dot =
    column.decimalDot ||
    (!column.decimalComma && all.some((other) => other.decimalDot));
  if (comma === dot) return null;
  return comma ? 'thousands' : 'decimal';
}

async function loadNumberFields(
  prisma: PrismaService,
  tenantId: string,
  entityType: ImportEntityType,
  mapping: Record<string, string>,
): Promise<string[]> {
  const fields = [...(NUMBER_FIELDS[entityType] ?? [])];
  const entity = CUSTOM_FIELD_ENTITIES[entityType];
  const custom = entity ? extractCustomFieldMappings(mapping) : [];
  if (!entity || custom.length === 0) return fields;

  const defs = await prisma.customFieldDefinition.findMany({
    where: {
      tenant_id: tenantId,
      entity,
      type: CustomFieldType.NUMBER,
      archived: false,
      key: { in: custom.map(({ key }) => key) },
    },
    select: { key: true },
  });
  const numberKeys = new Set(defs.map((def) => def.key));
  for (const { key } of custom) {
    if (numberKeys.has(key)) fields.push(`custom_fields.${key}`);
  }
  return fields;
}

/**
 * Reads the whole file once and notes on the job options which columns write
 * thousands with a dot. Throws while that is doubtful and the user has not chosen.
 */
export async function resolveImportNumberFormat(params: {
  prisma: PrismaService;
  tenantId: string;
  entityType: ImportEntityType;
  mapping: Record<string, string>;
  headers: string[];
  /** Set when `headers` and `rows` lack the leading columns of the file. */
  columnOffset?: number;
  rows: Iterable<string[]> | AsyncIterable<string[]>;
  options: ImportJobOptions;
}): Promise<void> {
  const fields = await loadNumberFields(
    params.prisma,
    params.tenantId,
    params.entityType,
    params.mapping,
  );
  const columns: ColumnEvidence[] = numberColumns(
    fields,
    params.mapping,
    params.headers,
    params.columnOffset,
  ).map((column) => ({
    ...column,
    decimalComma: false,
    decimalDot: false,
    ambiguousValue: null,
  }));
  if (columns.length === 0) return;

  for await (const row of params.rows) {
    for (const column of columns) readCell(column, row[column.index]);
  }

  const thousands: string[] = [];
  for (const column of columns) {
    if (column.ambiguousValue === null) continue;
    const reading =
      readingOf(column, columns) ?? params.options.ambiguous_number_reading;
    if (!reading) {
      throw new UnprocessableEntityException({
        code: IMPORT_ERROR_CODES.AMBIGUOUS_NUMBER_FORMAT,
        message: `Ambiguous number "${column.ambiguousValue}" in column "${column.header}"`,
        value: column.ambiguousValue,
        column: column.header,
      });
    }
    if (reading === 'thousands') thousands.push(column.field);
  }
  if (thousands.length > 0) params.options.thousands_dot_fields = thousands;
}

/** Drops the thousands dot of ambiguous cells before the planners read them. */
export function applyImportNumberFormat(
  parsed: ParsedCsv,
  mapping: Record<string, string>,
  options: ImportJobOptions,
): ParsedCsv {
  const columns = numberColumns(
    options.thousands_dot_fields ?? [],
    mapping,
    parsed.headers,
  );
  if (columns.length === 0) return parsed;
  const indexes = new Set(columns.map((column) => column.index));
  return {
    ...parsed,
    rows: parsed.rows.map((row) =>
      row.map((cell, index) =>
        indexes.has(index) && AMBIGUOUS_VALUE.test(compact(cell))
          ? compact(cell).replace('.', '')
          : cell,
      ),
    ),
  };
}
