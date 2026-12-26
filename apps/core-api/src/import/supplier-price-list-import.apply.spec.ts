import { ImportRowAction, type Prisma } from '@prisma/client';
import {
  planSupplierPriceListDryRunRow,
  type SupplierPriceListCatalogItem,
  type SupplierPriceListMatchContext,
} from './supplier-price-list-import.logic.js';
import { applySupplierImportRow } from './supplier-price-list-import.apply.js';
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
      findFirst: jest.fn().mockResolvedValue({ id: 'item-1', ...now }),
      update: jest.fn(),
    },
    catalogPriceHistory: {
      findFirst: jest
        .fn()
        .mockResolvedValue(writtenByJob ? { id: 'history-1' } : null),
      create: jest.fn(),
    },
    vendorArticle: {
      findMany: jest.fn().mockResolvedValue([]),
      create: jest.fn(),
    },
    importJobRow: { update: jest.fn() },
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
