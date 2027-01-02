import { BadRequestException } from '@nestjs/common';
import { ImportRowAction } from '@prisma/client';
import { IMPORT_ERROR_CODES } from './import.constants.js';
import type { ImportJobOptions } from './import.types.js';
import {
  assertFileBrand,
  suppliesSeveralBrands,
} from './supplier-price-list-brand-required.js';
import {
  planSupplierPriceListDryRunRow,
  type SupplierPriceListCatalogItem,
  type SupplierPriceListMatchContext,
} from './supplier-price-list-import.logic.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { describe, expect, it, vi } from 'vitest';

const AUDI = 1;
const BMW = 2;

const part = (
  id: string,
  sku: string,
  brandId: number | null,
  ean: string | null = null,
): SupplierPriceListCatalogItem => ({
  id,
  sku,
  name: sku,
  cost_price: 10,
  retail_price: 20,
  brand_id: brandId,
  ean,
});

function context(
  parts: SupplierPriceListCatalogItem[],
  links: Array<[string, SupplierPriceListCatalogItem]> = [],
  overrides: Partial<SupplierPriceListMatchContext> = {},
): SupplierPriceListMatchContext {
  const linked = new Map<string, SupplierPriceListCatalogItem[]>();
  for (const [articleNo, item] of links) {
    linked.set(articleNo, [...(linked.get(articleNo) ?? []), item]);
  }
  return {
    catalogItemByEan: new Map(
      parts.flatMap((p) => (p.ean ? [[p.ean, p] as const] : [])),
    ),
    catalogItemsByVendorArticleNo: linked,
    catalogItemBySku: new Map(parts.map((p) => [p.sku.toUpperCase(), p])),
    brandByName: new Map([
      ['audi', { id: AUDI, name: 'Audi' }],
      ['bmw', { id: BMW, name: 'BMW' }],
    ]),
    articleNoSeenInFile: new Map(),
    plannedSkus: new Set(),
    plannedEanBrands: new Map(),
    claimedBrandByItemId: new Map(),
    ...overrides,
  };
}

function plan(
  ctx: SupplierPriceListMatchContext,
  brand: string | null,
  options: ImportJobOptions = { create_new_catalog_items: true },
  rowNo = 1,
  articleNo = '1001',
  ean: string | null = null,
) {
  return planSupplierPriceListDryRunRow(
    rowNo,
    {
      supplier_article_no: articleNo,
      ean,
      description: 'Teil',
      brand,
      cost_price: 30,
      rrp: null,
      unit: 'pcs',
    },
    ctx,
    options,
  );
}

const audiPart = part('audi-1001', '1001', AUDI);

describe('AUT-4668 supplier price list: brand of the row', () => {
  it('WHEN brand B lists 1001 and brand A holds 1001 THEN B gets its own part with a prefixed number', () => {
    const row = plan(context([audiPart]), 'BMW');

    expect(row.action).toBe(ImportRowAction.CREATE);
    expect(row.entity_id).toBeNull();
    expect(row.normalized).toMatchObject({ brand_id: BMW, sku: 'BMW-1001' });
  });

  it('WHEN the supplier number is linked to brand A only THEN brand B does not take that link', () => {
    const row = plan(context([audiPart], [['1001', audiPart]]), 'BMW');

    expect(row.action).toBe(ImportRowAction.CREATE);
    expect(row.entity_id).toBeNull();
  });

  it('WHEN creating is off and only brand A holds the number THEN the row is an error naming brand A', () => {
    const row = plan(context([audiPart]), 'BMW', {});

    expect(row.action).toBe(ImportRowAction.ERROR);
    expect(row.errors).toEqual([
      expect.objectContaining({
        code: IMPORT_ERROR_CODES.PART_OTHER_BRAND,
        params: { brand: 'Audi' },
      }),
    ]);
  });

  it('WHEN the EAN belongs to a part of another brand THEN the row is an error even with creating on', () => {
    const withEan = part('audi-1', '9', AUDI, '4012345678901');
    const row = plan(
      context([withEan]),
      'BMW',
      undefined,
      1,
      '1001',
      '4012345678901',
    );

    expect(row.action).toBe(ImportRowAction.ERROR);
    expect(row.errors[0]?.code).toBe(IMPORT_ERROR_CODES.PART_OTHER_BRAND);
  });

  it('WHEN both brands have 1001 in one file THEN neither is a duplicate and each gets its own number', () => {
    const ctx = context([]);

    const first = plan(ctx, 'Audi');
    const second = plan(ctx, 'BMW', undefined, 2);

    expect([first.action, second.action]).toEqual([
      ImportRowAction.CREATE,
      ImportRowAction.CREATE,
    ]);
    expect([first.normalized?.sku, second.normalized?.sku]).toEqual([
      '1001',
      'BMW-1001',
    ]);
  });

  it('WHEN one brand has the same number twice THEN the second row is a duplicate', () => {
    const ctx = context([]);
    plan(ctx, 'Audi');

    const second = plan(ctx, 'audi', undefined, 2);

    expect(second.errors[0]?.code).toBe(
      IMPORT_ERROR_CODES.DUPLICATE_ARTICLE_NO_IN_FILE,
    );
  });

  it('WHEN the new part was created before with a prefix THEN the next list finds it', () => {
    const own = part('bmw-new', 'BMW-1001', BMW);
    const row = plan(context([audiPart, own]), 'BMW', {});

    expect(row.entity_id).toBe('bmw-new');
    expect(row.action).toBe(ImportRowAction.UPDATE);
  });

  it('WHEN the prefixed number is taken too THEN the row is an error', () => {
    const other = part('x', 'BMW-1001', AUDI);
    const row = plan(context([audiPart, other]), 'BMW');

    expect(row.errors[0]?.code).toBe(IMPORT_ERROR_CODES.PART_NUMBER_TAKEN);
  });

  it('WHEN the brand is chosen for the whole file THEN rows without a brand use it', () => {
    const row = plan(context([audiPart], [], { fileBrandId: BMW }), null);

    expect(row.action).toBe(ImportRowAction.CREATE);
    expect(row.normalized).toMatchObject({ brand_id: BMW, sku: 'BMW-1001' });
  });

  it('WHEN the supplier has several brands and a row has none THEN the row is an error', () => {
    const row = plan(context([audiPart], [], { requireBrand: true }), null);

    expect(row.errors[0]?.code).toBe(IMPORT_ERROR_CODES.ROW_BRAND_MISSING);
  });

  it('WHEN a row without brand fits parts of two brands THEN no part is chosen', () => {
    const bmwPart = part('bmw-1001', 'BMW-1001', BMW);
    const row = plan(
      context(
        [audiPart, bmwPart],
        [
          ['1001', audiPart],
          ['1001', bmwPart],
        ],
      ),
      null,
    );

    expect(row.errors[0]).toMatchObject({
      code: IMPORT_ERROR_CODES.ARTICLE_NO_AMBIGUOUS,
      params: { parts: '1001, BMW-1001' },
    });
  });

  it('WHEN a part has no brand and nothing is confirmed THEN the row writes nothing', () => {
    const row = plan(context([part('p', '1001', null)]), 'BMW');

    expect(row.action).toBe(ImportRowAction.SKIP);
    expect(row.warnings.map((w) => w.code)).toEqual([
      IMPORT_ERROR_CODES.PART_BRAND_UNCONFIRMED,
    ]);
    expect(row.normalized).toMatchObject({ brand_unconfirmed: true });
  });

  it('WHEN the brand is confirmed THEN the part gets it and its price, and a second brand does not', () => {
    const ctx = context([part('p', '1001', null)]);
    const options = {
      create_new_catalog_items: true,
      confirm_unbranded_brand: true,
    };

    const first = plan(ctx, 'BMW', options);
    const second = plan(ctx, 'Audi', options, 2);

    expect(first.action).toBe(ImportRowAction.UPDATE);
    expect(first.normalized).toMatchObject({
      assign_brand_id: BMW,
      row_brand_id: BMW,
    });
    expect(second.action).toBe(ImportRowAction.CREATE);
    expect(second.normalized?.sku).toBe('AUDI-1001');
  });
});

describe('AUT-4668 unknown brand and duplicates', () => {
  const unbranded = () => part('p', '1001', null);
  const create = { create_new_catalog_items: true };

  it('WHEN a part has no brand and the row names an unknown one THEN nothing is written', () => {
    const ctx = context([unbranded()]);

    const known = plan(ctx, 'BMW');
    const unknown = plan(ctx, 'Foo', create, 2);

    expect(known.action).toBe(ImportRowAction.SKIP);
    expect(unknown.action).toBe(ImportRowAction.ERROR);
    expect(unknown.errors[0]).toMatchObject({
      code: IMPORT_ERROR_CODES.PART_BRAND_UNKNOWN,
      params: { brand: 'Foo' },
    });
  });

  it('WHEN two unknown brands list the number of an unbranded part THEN neither writes', () => {
    const ctx = context([unbranded()]);

    const rows = [plan(ctx, 'Foo'), plan(ctx, 'Bar', create, 2)];

    expect(rows.map((row) => row.action)).toEqual([
      ImportRowAction.ERROR,
      ImportRowAction.ERROR,
    ]);
  });

  it.each([
    ['existing part, empty row first', [audiPart], [null, 'Audi']],
    ['existing part, named row first', [audiPart], ['Audi', null]],
    ['new part, empty row first', [], [null, 'BMW']],
    ['new part, named row first', [], ['BMW', null]],
  ])(
    'WHEN one number has a row with and one without a brand (%s) THEN the second is a duplicate',
    (_label, parts, [first, second]) => {
      const ctx = context(parts);
      plan(ctx, first);

      const row = plan(ctx, second, create, 2);

      expect(row.errors[0]?.code).toBe(
        IMPORT_ERROR_CODES.DUPLICATE_ARTICLE_NO_IN_FILE,
      );
    },
  );

  it.each([
    ['same brand', 'BMW'],
    ['empty brand first', null],
  ])(
    'WHEN a new number comes twice in another spelling (%s) THEN no second part is planned',
    (_label, first) => {
      const ctx = context([]);
      plan(ctx, first, create, 1, 'ab1');

      const row = plan(ctx, 'BMW', create, 2, 'AB1');

      expect(row.errors[0]?.code).toBe(
        IMPORT_ERROR_CODES.DUPLICATE_ARTICLE_NO_IN_FILE,
      );
    },
  );

  it.each([
    ['same number', '1001'],
    ['different numbers', '2002'],
  ])(
    'WHEN two brands bring one EAN for new parts (%s) THEN the second row is an error',
    (_label, secondNo) => {
      const ctx = context([]);
      plan(ctx, 'Audi', create, 1, '1001', '4012345678901');

      const row = plan(ctx, 'BMW', create, 2, secondNo, '4012345678901');

      expect(row.errors[0]).toMatchObject({
        code: IMPORT_ERROR_CODES.PART_OTHER_BRAND,
        params: { brand: 'Audi' },
      });
    },
  );

  it.each(['4,00612E+12', '0', '0000000000000'])(
    'WHEN two brands bring the unreadable EAN %s THEN both get their part',
    (ean) => {
      const ctx = context([]);
      plan(ctx, 'Audi', create, 1, '1001', ean);

      const row = plan(ctx, 'BMW', create, 2, '2002', ean);

      expect(row.action).toBe(ImportRowAction.CREATE);
    },
  );

  it('WHEN a row without brand comes first with an EAN THEN two brands still cannot share it', () => {
    const ctx = context([]);
    const ean = '4012345678901';
    plan(ctx, null, create, 1, '1000', ean);
    plan(ctx, 'Audi', create, 2, '1001', ean);

    const row = plan(ctx, 'BMW', create, 3, '2002', ean);

    expect(row.errors[0]?.code).toBe(IMPORT_ERROR_CODES.PART_OTHER_BRAND);
  });

  it('WHEN one brand brings an EAN twice under two numbers THEN both parts are planned', () => {
    const ctx = context([]);
    plan(ctx, 'Audi', create, 1, '1001', '4012345678901');

    const row = plan(ctx, 'Audi', create, 2, '2002', '4012345678901');

    expect(row.action).toBe(ImportRowAction.CREATE);
  });

  it('WHEN two spellings of a number hit one part THEN the second is a duplicate', () => {
    const ctx = context([part('a', 'AB1', AUDI)]);
    plan(ctx, 'Audi', create, 1, 'AB1');

    const second = plan(ctx, 'Audi', create, 2, 'ab1');

    expect(second.errors[0]?.code).toBe(
      IMPORT_ERROR_CODES.DUPLICATE_ARTICLE_NO_IN_FILE,
    );
  });
});

describe('AUT-4668 brand for the whole file', () => {
  const prisma = (supplied: number, chosen = 1) =>
    ({
      brand: {
        count: vi.fn((args: { where: { id?: number } }) =>
          Promise.resolve(args.where.id === undefined ? supplied : chosen),
        ),
      },
    }) as unknown as PrismaService;
  const input = (
    mapping: Record<string, string> = {},
    options: ImportJobOptions = {},
  ) => ({ tenantId: 't', vendorId: 'v', mapping, options });
  const code = (promise: Promise<void>) =>
    promise.then(
      () => null,
      (error: BadRequestException) =>
        (error.getResponse() as { code: string }).code,
    );

  it('WHEN several brands, no column and no choice THEN the import does not start', async () => {
    await expect(code(assertFileBrand(prisma(2), input()))).resolves.toBe(
      IMPORT_ERROR_CODES.FILE_BRAND_REQUIRED,
    );
  });

  it('WHEN there is one brand, a brand column or a choice THEN the import starts', async () => {
    await expect(code(assertFileBrand(prisma(1), input()))).resolves.toBeNull();
    await expect(
      code(assertFileBrand(prisma(2), input({ brand: 'Marke' }))),
    ).resolves.toBeNull();
    await expect(
      code(assertFileBrand(prisma(2), input({}, { brand_id: AUDI }))),
    ).resolves.toBeNull();
  });

  it('WHEN the chosen brand does not exist THEN the import does not start', async () => {
    await expect(
      code(assertFileBrand(prisma(2, 0), input({}, { brand_id: 99 }))),
    ).resolves.toBe(IMPORT_ERROR_CODES.FILE_BRAND_NOT_FOUND);
  });

  it('counts only the brands of the importing supplier', () => {
    const brands = [{ vendors: [{ id: 'v' }] }, { vendors: [{ id: 'other' }] }];
    expect(suppliesSeveralBrands(brands, 'v')).toBe(false);
    expect(
      suppliesSeveralBrands([...brands, { vendors: [{ id: 'v' }] }], 'v'),
    ).toBe(true);
  });
});
