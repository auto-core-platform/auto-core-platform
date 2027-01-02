import { describe, expect, it, vi } from 'vitest';
import { ImportRowAction, type Prisma } from '@prisma/client';
import { computeDryRunTotals } from './import-totals.util.js';
import { applySupplierImportRow } from './supplier-price-list-import.apply.js';
import {
  planSupplierPriceListDryRunRow,
  type SupplierPriceListMatchContext,
} from './supplier-price-list-import.logic.js';
import {
  brandsOfOtherSuppliers,
  indexSupplierOffers,
} from './supplier-price-list-main-supplier.js';

const ITEM = {
  id: 'item-1',
  sku: 'ART-1',
  name: 'Teil',
  cost_price: 10,
  retail_price: 15,
  brand_id: 7,
};

function context(
  overrides: Partial<SupplierPriceListMatchContext> = {},
): SupplierPriceListMatchContext {
  return {
    catalogItemByEan: new Map(),
    catalogItemsByVendorArticleNo: new Map(),
    catalogItemBySku: new Map([['ART-1', ITEM]]),
    otherSupplierBrandIds: new Set([7]),
    ...overrides,
  };
}

const ROW = {
  supplier_article_no: 'ART-1',
  ean: null,
  description: 'Teil',
  brand: null,
  cost_price: 40,
  rrp: null,
  unit: 'pcs',
};

describe('supplier price list: main supplier of a part', () => {
  it('WHEN brands are grouped THEN only makes of other suppliers block the importing one', () => {
    const blocked = brandsOfOtherSuppliers(
      [
        { id: 1, vendors: [{ id: 'importing' }] },
        { id: 2, vendors: [{ id: 'other' }] },
        { id: 3, vendors: [{ id: 'other' }, { id: 'importing' }] },
        { id: 4, vendors: [] },
      ],
      'importing',
    );

    expect([...blocked]).toEqual([2]);
  });

  it('WHEN another supplier carries the make THEN the row changes only the offer, without price jump', () => {
    const result = planSupplierPriceListDryRunRow(1, ROW, context());

    expect(result.action).toBe(ImportRowAction.UPDATE);
    expect(result.warnings).toEqual([]);
    expect(result.normalized).toMatchObject({
      price_scope: 'SUPPLIER_ONLY',
      cost_price: 40,
      retail_price: 15,
      price_jump_flagged: false,
      price_check: null,
    });
    expect(computeDryRunTotals([result])).toMatchObject({
      update: 1,
      supplier_offer_only: 1,
      flagged_jumps: 0,
    });
  });

  it('WHEN the supplier article already holds the offer THEN the row is skipped', () => {
    const offers = indexSupplierOffers([
      {
        vendor_article_no: 'art-1',
        catalog_item_id: 'item-1',
        last_cost: 40,
        last_rrp: null,
      },
    ]);

    const result = planSupplierPriceListDryRunRow(
      1,
      ROW,
      context({ offerByVendorArticleNo: offers }),
    );

    expect(result.action).toBe(ImportRowAction.SKIP);
  });

  it('WHEN "also use as the part\'s price" is set THEN the row writes the part price', () => {
    const result = planSupplierPriceListDryRunRow(1, ROW, context(), {
      use_as_part_price: true,
    });

    expect(result.normalized).toMatchObject({
      price_scope: 'PART',
      price_jump_flagged: true,
    });
  });

  it('WHEN one offer-only row is applied alone THEN the part is not updated and the history row has no prices', async () => {
    const fn = () => vi.fn<(args?: unknown) => Promise<unknown>>();
    const tx = {
      catalogItem: {
        findFirst: fn().mockResolvedValue(ITEM),
        update: fn(),
      },
      catalogPriceHistory: { create: fn() },
      vendorArticle: {
        findMany: fn().mockResolvedValue([]),
        create: fn(),
      },
      importJobRow: { update: fn() },
    };

    await applySupplierImportRow(
      tx as unknown as Prisma.TransactionClient,
      { tenantId: 't', vendorId: 'v', jobId: 'j', sourceSystem: 'supplier' },
      {
        row_no: 1,
        action: ImportRowAction.UPDATE,
        entity_id: 'item-1',
        external_id: 'ART-1',
        normalized_json: {
          supplier_article_no: 'ART-1',
          cost_price: 40,
          retail_price: 15,
          price_scope: 'SUPPLIER_ONLY',
        },
      },
    );

    expect(tx.catalogItem.update).not.toHaveBeenCalled();
    expect(tx.catalogPriceHistory.create).toHaveBeenCalledWith({
      data: { tenant_id: 't', catalog_item_id: 'item-1', import_job_id: 'j' },
    });
    expect(tx.vendorArticle.create).toHaveBeenCalled();
  });
});
