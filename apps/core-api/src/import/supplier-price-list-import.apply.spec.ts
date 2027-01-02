import { describe, expect, it, vi } from 'vitest';
import { ImportRowAction, type Prisma } from '@prisma/client';
import {
  planSupplierPriceListDryRunRow,
  type SupplierPriceListCatalogItem,
  type SupplierPriceListMatchContext,
} from './supplier-price-list-import.logic.js';
import {
  applySupplierImportChunk,
  applySupplierImportRow,
} from './supplier-price-list-import.apply.js';
import type { ImportApplyRow } from './import-type-handler.js';

const ctx = {
  tenantId: 'tenant-1',
  vendorId: 'vendor-1',
  jobId: 'job-1',
  sourceSystem: 'supplier',
};

type Prices = { cost_price: number | null; retail_price: number };

/** The preview row exactly as the dry run plans it for a part with these prices. */
function preview(atPreview: Prices): ImportApplyRow {
  const item: SupplierPriceListCatalogItem = {
    id: 'item-1',
    sku: 'ART-1',
    name: 'Filter',
    ...atPreview,
  };
  const planned = planSupplierPriceListDryRunRow(
    1,
    {
      supplier_article_no: 'ART-1',
      ean: null,
      description: 'Filter',
      brand: null,
      cost_price: 11,
      rrp: null,
      unit: 'pcs',
    },
    {
      catalogItemByEan: new Map(),
      catalogItemsByVendorArticleNo: new Map(),
      catalogItemBySku: new Map([['ART-1', item]]),
    } satisfies SupplierPriceListMatchContext,
  );
  return {
    row_no: 1,
    action: ImportRowAction.UPDATE,
    entity_id: planned.entity_id,
    external_id: planned.external_id,
    normalized_json: planned.normalized as Prisma.JsonObject,
  };
}

function catalog(now: Prices, writtenByJob = false) {
  const tx = {
    catalogItem: {
      findFirst: vi.fn().mockResolvedValue({ id: 'item-1', ...now }),
      update: vi.fn(),
    },
    catalogPriceHistory: {
      findFirst: vi
        .fn()
        .mockResolvedValue(writtenByJob ? { id: 'history-1' } : null),
      create: vi.fn(),
    },
    vendorArticle: {
      findMany: vi.fn().mockResolvedValue([]),
      create: vi.fn(),
    },
    importJobRow: { update: vi.fn() },
  };
  return {
    tx,
    apply: (row: ImportApplyRow) =>
      applySupplierImportRow(
        tx as unknown as Prisma.TransactionClient,
        ctx,
        row,
      ),
  };
}

describe('supplier price list: price changed after the preview', () => {
  const atPreview = { cost_price: 10, retail_price: 20 };

  it('keeps the prices a person set after the preview', async () => {
    const { tx, apply } = catalog({ cost_price: 15, retail_price: 35 });

    await expect(apply(preview(atPreview))).rejects.toThrow(
      'Einkaufspreis wurde seit der Vorschau im Katalog geändert',
    );
    expect(tx.catalogItem.update).not.toHaveBeenCalled();
    expect(tx.vendorArticle.create).not.toHaveBeenCalled();
  });

  it('keeps a cost price entered for a part that had none at the preview', async () => {
    const { tx, apply } = catalog({ cost_price: 15, retail_price: 20 });

    await expect(
      apply(preview({ cost_price: null, retail_price: 20 })),
    ).rejects.toThrow('Einkaufspreis');
    expect(tx.catalogItem.update).not.toHaveBeenCalled();
  });

  it('imports an unchanged price', async () => {
    const { tx, apply } = catalog(atPreview);

    await apply(preview(atPreview));

    expect(tx.catalogItem.update).toHaveBeenCalledWith({
      where: { id: 'item-1' },
      data: { cost_price: 11, retail_price: 20 },
    });
  });

  it('writes a second row of the file for a part this job has already priced', async () => {
    const { tx, apply } = catalog({ cost_price: 12, retail_price: 20 }, true);

    await apply(preview(atPreview));

    expect(tx.catalogItem.update).toHaveBeenCalledWith({
      where: { id: 'item-1' },
      data: { cost_price: 11, retail_price: 20 },
    });
  });
});

describe('supplier price list: brand confirmed at an unchanged price', () => {
  const confirmedRow: ImportApplyRow = {
    row_no: 1,
    action: ImportRowAction.UPDATE,
    entity_id: 'item-1',
    external_id: 'ART-1',
    normalized_json: {
      supplier_article_no: 'ART-1',
      cost_price: 10,
      retail_price: 20,
      old_cost_price: 10,
      old_retail_price: 20,
      row_brand_id: 2,
      assign_brand_id: 2,
    },
  };
  const item = { id: 'item-1', cost_price: 10, retail_price: 20 };
  const history = {
    tenant_id: 'tenant-1',
    catalog_item_id: 'item-1',
    import_job_id: 'job-1',
  };

  function database() {
    return {
      catalogItem: {
        findFirst: vi.fn().mockResolvedValue({ ...item, brand_id: null }),
        findMany: vi.fn().mockResolvedValue([{ ...item, brand_id: null }]),
        update: vi.fn(),
      },
      catalogPriceHistory: {
        findFirst: vi.fn(),
        create: vi.fn(),
        createMany: vi.fn(),
      },
      vendorArticle: {
        findMany: vi.fn().mockResolvedValue([]),
        create: vi.fn(),
        createMany: vi.fn(),
      },
      importJobRow: { update: vi.fn() },
    };
  }

  it('records the supplier article for the undo, row by row', async () => {
    const tx = database();

    await applySupplierImportRow(
      tx as unknown as Prisma.TransactionClient,
      ctx,
      confirmedRow,
    );

    expect(tx.catalogPriceHistory.create).toHaveBeenCalledWith({
      data: history,
    });
  });

  it('records the supplier article for the undo, in a chunk', async () => {
    const tx = database();

    await applySupplierImportChunk(
      tx as unknown as Prisma.TransactionClient,
      ctx,
      [confirmedRow],
    );

    expect(tx.catalogPriceHistory.createMany).toHaveBeenCalledWith({
      data: [history],
    });
  });
});
