import { describe, expect, it, vi } from 'vitest';
import { UnprocessableEntityException } from '@nestjs/common';
import { ImportEntityType } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  applyImportNumberFormat,
  resolveImportNumberFormat,
} from './import-number-format.js';
import type { ImportJobOptions } from './import.types.js';
import { normalizePartRow } from './part-import.logic.js';
import { normalizeSupplierPriceListRow } from './supplier-price-list-import.logic.js';

const findMany = vi.fn();
const prisma = {
  customFieldDefinition: { findMany },
} as unknown as PrismaService;

const HEADERS = ['article', 'description', 'cost_price', 'rrp'];
const MAPPING = { supplier_article_no: 'article', cost_price: 'cost_price' };

async function resolve(
  cells: Array<[string, string?]>,
  options: ImportJobOptions = {},
  entityType: ImportEntityType = ImportEntityType.SUPPLIER_PRICE_LIST,
) {
  const rows = cells.map(([cost, rrp], i) => [
    `A${i}`,
    'Teil',
    cost,
    rrp ?? '',
  ]);
  await resolveImportNumberFormat({
    prisma,
    tenantId: 't1',
    entityType,
    mapping: MAPPING,
    headers: HEADERS,
    rows,
    options,
  });
  const parsed = applyImportNumberFormat(
    { headers: HEADERS, rows, delimiter: ';', sha256: '' },
    MAPPING,
    options,
  );
  return parsed.rows.map((row) => {
    const record = Object.fromEntries(HEADERS.map((h, i) => [h, row[i]]));
    return normalizeSupplierPriceListRow(record, MAPPING).row?.cost_price;
  });
}

describe('import number format (AUT-3475)', () => {
  it('reads "1.200" as 1200 when the column has a decimal comma', async () => {
    await expect(resolve([['1.200'], ['1.234,56']])).resolves.toEqual([
      1200, 1234.56,
    ]);
  });

  it('reads "1.200" as 1200 when another column of the file has a decimal comma', async () => {
    await expect(resolve([['1.200', '1500,00']])).resolves.toEqual([1200]);
  });

  it('reads "1.200" as 1200 when the column has repeated thousands dots', async () => {
    await expect(resolve([['1.200'], ['1.234.567']])).resolves.toEqual([
      1200, 1234567,
    ]);
  });

  it('keeps "12.50" and "1,234.56" and reads "1.200" as 1,2 in a dot-decimal file', async () => {
    await expect(
      resolve([['12.50'], ['1,234.56'], ['1.200']]),
    ).resolves.toEqual([12.5, 1234.56, 1.2]);
  });

  it.each([
    ['nothing else to go by', [['1.200'], ['45']]],
    ['the file contradicts itself', [['1.200'], ['12.50'], ['3,50']]],
    ['dot column next to a comma column', [['1.200', '5,00'], ['12.50']]],
  ] as Array<[string, Array<[string, string?]>]>)(
    'asks when %s',
    async (_case, cells) => {
      const error = await resolve(cells).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(UnprocessableEntityException);
      expect((error as UnprocessableEntityException).getResponse()).toEqual(
        expect.objectContaining({
          code: 'IMPORT_AMBIGUOUS_NUMBER_FORMAT',
          value: '1.200',
          column: 'cost_price',
        }),
      );
    },
  );

  it.each([
    ['thousands', 1200],
    ['decimal', 1.2],
  ] as const)('applies the choice "%s"', async (reading, expected) => {
    await expect(
      resolve([['1.200']], { ambiguous_number_reading: reading }),
    ).resolves.toEqual([expected]);
  });

  it('does not ask without a doubtful value', async () => {
    const options: ImportJobOptions = {};
    await expect(resolve([['45'], ['0.125']], options)).resolves.toEqual([
      45, 0.125,
    ]);
    expect(options.thousands_dot_fields).toBeUndefined();
  });

  it.each([
    [ImportEntityType.LABOR_OPERATION, 'standard_aw'],
    [ImportEntityType.LABOR_STANDARD_TIME, 'standard_aw'],
    [ImportEntityType.LABOR_PRICE_GROUP, 'hourly_rate'],
    [ImportEntityType.LABOR_PACKAGE, 'unit_price'],
    [ImportEntityType.PART_SITE_SETTING, 'min_stock'],
    [ImportEntityType.PART_SITE_SETTING, 'refill_to'],
    [ImportEntityType.PART_SITE_MONTHLY_QUANTITY, 'quantity'],
    [ImportEntityType.STOCK_OPENING_BALANCE, 'quantity'],
    [ImportEntityType.STOCK_OPENING_BALANCE, 'unit_cost'],
    [ImportEntityType.VEHICLE_STOCK_OPENING, 'purchase_price'],
    [ImportEntityType.VEHICLE_STOCK_OPENING_COST, 'amount'],
  ])('applies the same rule to %s', async (entityType, field) => {
    const options: ImportJobOptions = {};
    await resolveImportNumberFormat({
      prisma,
      tenantId: 't1',
      entityType,
      mapping: { [field]: 'Wert' },
      headers: ['Wert'],
      rows: [['1.200'], ['1,5']],
      options,
    });
    expect(options.thousands_dot_fields).toEqual([field]);
  });

  it('reads the thousands dot of a negative stock cost', async () => {
    const options: ImportJobOptions = {};
    const mapping = { amount: 'Betrag' };
    const parsed = {
      headers: ['Betrag'],
      rows: [['-1.500'], ['-1.234,56']],
      sha256: '',
      delimiter: ';' as const,
    };

    await resolveImportNumberFormat({
      prisma,
      tenantId: 't1',
      entityType: ImportEntityType.VEHICLE_STOCK_OPENING_COST,
      mapping,
      headers: parsed.headers,
      rows: parsed.rows,
      options,
    });

    expect(applyImportNumberFormat(parsed, mapping, options).rows).toEqual([
      ['-1500'],
      ['-1.234,56'],
    ]);
  });

  it('covers NUMBER custom fields and leaves text ones alone', async () => {
    findMany.mockResolvedValue([{ key: 'mileage' }]);
    const mapping = {
      'custom_fields.mileage': 'Laufleistung',
      'custom_fields.note': 'Notiz',
    };
    const parsed = {
      headers: ['Laufleistung', 'Notiz'],
      rows: [['1.200', '1.200']],
      delimiter: ';' as const,
      sha256: '',
    };
    const options: ImportJobOptions = { ambiguous_number_reading: 'thousands' };
    await resolveImportNumberFormat({
      prisma,
      tenantId: 't1',
      entityType: ImportEntityType.VEHICLE,
      mapping,
      headers: parsed.headers,
      rows: parsed.rows,
      options,
    });
    expect(applyImportNumberFormat(parsed, mapping, options).rows).toEqual([
      ['1200', '1.200'],
    ]);
  });

  it.each([
    ['upload', [] as string[], 3],
    ['re-imported error report', ['row_no'], 4],
  ])(
    'finds the picked one of two repeated headings (%s, AUT-3483)',
    async (_variant, before, position) => {
      const headers = [...before, 'article', 'EK', 'EK'];
      const rows = [[...before.map(() => '1'), 'A0', '1,50', '1.200']];
      const mapping = { cost_price: `EK (Spalte ${position})` };
      const options: ImportJobOptions = {
        ambiguous_number_reading: 'thousands',
      };
      await resolveImportNumberFormat({
        prisma,
        tenantId: 't1',
        entityType: ImportEntityType.SUPPLIER_PRICE_LIST,
        mapping,
        headers,
        rows,
        options,
      });
      const parsed = applyImportNumberFormat(
        { headers, rows, delimiter: ';', sha256: '' },
        mapping,
        options,
      );
      expect(parsed.rows[0].slice(-2)).toEqual(['1,50', '1200']);
    },
  );
});

describe('import number format for parts (AUT-3481)', () => {
  const headers = ['external_id', 'sku', 'name', 'unit', 'retail_price'];
  const mapping = Object.fromEntries(headers.map((h) => [h, h]));

  async function retailPrices(
    prices: string[],
    options: ImportJobOptions = {},
  ) {
    const rows = prices.map((price, i) => [
      `P${i}`,
      `S${i}`,
      'Teil',
      'pcs',
      price,
    ]);
    const parsed = { headers, rows, delimiter: ';' as const, sha256: '' };
    await resolveImportNumberFormat({
      prisma,
      tenantId: 't1',
      entityType: ImportEntityType.PART,
      mapping,
      headers,
      rows,
      options,
    });
    return applyImportNumberFormat(parsed, mapping, options).rows.map((row) => {
      const record = Object.fromEntries(headers.map((h, i) => [h, row[i]]));
      return normalizePartRow(record, mapping, 'test', {
        brandByName: new Map(),
        revenueGroupByCode: new Map(),
        vendorIdByExternalId: new Map(),
      }).row?.retail_price;
    });
  }

  it('reads "1.200" as 1200 next to a decimal comma', async () => {
    await expect(retailPrices(['12,50', '1.200'])).resolves.toEqual([
      12.5, 1200,
    ]);
  });

  it('never reads "1.250" or "12.345" as thousands in a dot-decimal file', async () => {
    await expect(retailPrices(['12.50', '1.250', '12.345'])).resolves.toEqual([
      12.5,
      1.25,
      undefined,
    ]);
  });

  it('asks about "1.200" on its own', async () => {
    const error = await retailPrices(['1.200']).catch((e: unknown) => e);
    expect((error as UnprocessableEntityException).getResponse()).toEqual(
      expect.objectContaining({
        code: 'IMPORT_AMBIGUOUS_NUMBER_FORMAT',
        column: 'retail_price',
      }),
    );
  });

  it.each([
    ['thousands', 1200],
    ['decimal', 1.2],
  ] as const)('applies the choice "%s"', async (reading, expected) => {
    await expect(
      retailPrices(['1.200'], { ambiguous_number_reading: reading }),
    ).resolves.toEqual([expected]);
  });
});
