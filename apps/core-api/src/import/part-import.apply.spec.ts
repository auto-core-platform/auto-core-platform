import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ImportEntityType, ImportRowAction, Prisma } from '@prisma/client';
import {
  applyPartImportRow,
  resolvePartSupersessions,
} from './part-import.apply.js';
import type { ImportAuditWriter } from './import-audit.writer.js';
import type { PrismaService } from '../prisma/prisma.service.js';

function createTxMock() {
  return {
    catalogItem: {
      create: vi.fn(),
      findFirst: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
    },
    revenueGroup: {
      findFirst: vi.fn().mockResolvedValue(null),
      findMany: vi
        .fn()
        .mockResolvedValue([{ id: 9, tax_rate: 20, is_default: true }]),
    },
    externalIdMapping: {
      create: vi.fn(),
      upsert: vi.fn(),
    },
    vendorArticle: {
      findMany: vi.fn().mockResolvedValue([]),
      create: vi.fn(),
      update: vi.fn(),
    },
    importJobRow: {
      update: vi.fn(),
    },
    inventoryStock: { findFirst: vi.fn().mockResolvedValue(null) },
    inventoryTransaction: { findFirst: vi.fn().mockResolvedValue(null) },
    stockTransferLine: { findFirst: vi.fn().mockResolvedValue(null) },
    purchaseOrderItem: { findFirst: vi.fn().mockResolvedValue(null) },
    workshopTaskLineItem: { findFirst: vi.fn().mockResolvedValue(null) },
  };
}

describe('part-import.apply', () => {
  const audit: ImportAuditWriter = {
    writeEntityAudit: vi.fn(),
  } as unknown as ImportAuditWriter;

  const ctx = {
    tenantId: 'tenant-1',
    job: {
      id: 'job-1',
      source_system: 'incadea:pilot',
      options_json: {},
    },
    actorUserId: 'user-1',
    audit,
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('creates CatalogItem, ExternalIdMapping, and VendorArticle', async () => {
    const tx = createTxMock();
    tx.catalogItem.create.mockResolvedValue({
      id: 'item-1',
      sku: '0451103316',
      name: 'Ölfilter',
      unit: 'pcs',
      cost_price: 5.5,
      retail_price: 12.9,
      ean: '4006381333931',
      brand_id: 10,
      revenue_group_id: 20,
    });

    await applyPartImportRow(tx as unknown as Prisma.TransactionClient, ctx, {
      row_no: 1,
      action: ImportRowAction.CREATE,
      entity_id: null,
      external_id: 'P-001',
      normalized_json: {
        external_id: 'P-001',
        sku: '0451103316',
        name: 'Ölfilter',
        unit: 'pcs',
        cost_price: 5.5,
        retail_price: 12.9,
        ean: '4006381333931',
        brand_id: 10,
        revenue_group_id: 20,
        vendor_id: 'vendor-1',
        vendor_part_no: 'SUP-0451',
        is_core_part: true,
        core_charge_net: 35,
      },
    });

    expect(tx.catalogItem.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        tenant_id: 'tenant-1',
        sku: '0451103316',
        source_system: 'incadea:pilot',
        external_article_id: 'P-001',
        specs: { is_core_part: true, core_charge_net: 35 },
      }),
    });
    expect(tx.externalIdMapping.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        entity_type: ImportEntityType.PART,
        external_id: 'P-001',
        entity_id: 'item-1',
      }),
    });
    expect(tx.vendorArticle.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          tenant_id: 'tenant-1',
          vendor_id: 'vendor-1',
          catalog_item_id: 'item-1',
          vendor_article_no: 'SUP-0451',
        }),
      }),
    );
  });

  it('assigns the tenant default revenue group when the row has none (AUT-2168)', async () => {
    const tx = createTxMock();
    tx.revenueGroup.findFirst.mockResolvedValue({ id: 9 });
    tx.catalogItem.create.mockResolvedValue({ id: 'item-2', sku: 'X-1' });

    await applyPartImportRow(tx as unknown as Prisma.TransactionClient, ctx, {
      row_no: 1,
      action: ImportRowAction.CREATE,
      entity_id: null,
      external_id: 'P-002',
      normalized_json: {
        external_id: 'P-002',
        sku: 'X-1',
        name: 'Filter',
        unit: 'pcs',
        retail_price: 3,
      },
    });

    expect(tx.catalogItem.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ revenue_group_id: 9 }),
    });
  });

  it('resolves supersession chains in a second pass', async () => {
    const tx = createTxMock();
    const prismaMock = {
      externalIdMapping: {
        findMany: vi.fn().mockResolvedValue([
          { external_id: 'P-OLD', entity_id: 'item-old' },
          { external_id: 'P-NEW', entity_id: 'item-new' },
        ]),
      },
      $transaction: vi.fn((fn: (client: unknown) => Promise<void>) => fn(tx)),
    };

    await resolvePartSupersessions(
      prismaMock as unknown as PrismaService,
      'tenant-1',
      'incadea:pilot',
      [
        {
          row_no: 1,
          action: ImportRowAction.CREATE,
          entity_id: 'item-old',
          external_id: 'P-OLD',
          normalized_json: {
            external_id: 'P-OLD',
            superseded_by_external_id: 'P-NEW',
          },
        },
      ],
    );

    expect(tx.catalogItem.updateMany).toHaveBeenCalledWith({
      where: { tenant_id: 'tenant-1', id: 'item-old' },
      data: { superseded_by_id: 'item-new' },
    });
  });

  it('updates CatalogItem respecting fill_empty_only', async () => {
    const tx = createTxMock();
    tx.catalogItem.findFirst.mockResolvedValue({
      id: 'item-1',
      sku: '0451103316',
      name: 'Existing Name',
      unit: 'pcs',
      cost_price: 5.5,
      retail_price: 12.9,
      ean: null,
      brand_id: 10,
      revenue_group_id: 20,
      specs: null,
    });
    tx.catalogItem.update.mockResolvedValue({
      id: 'item-1',
      sku: '0451103316',
      name: 'Existing Name',
      unit: 'pcs',
      cost_price: 5.5,
      retail_price: 12.9,
      ean: '4006381333931',
      brand_id: 10,
      revenue_group_id: 20,
    });

    await applyPartImportRow(
      tx as unknown as Prisma.TransactionClient,
      {
        ...ctx,
        job: {
          ...ctx.job,
          options_json: { update_existing: true, fill_empty_only: true },
        },
      },
      {
        row_no: 1,
        action: ImportRowAction.UPDATE,
        entity_id: 'item-1',
        external_id: 'P-001',
        normalized_json: {
          external_id: 'P-001',
          sku: '0451103316',
          name: 'New Name',
          unit: 'pcs',
          cost_price: 6.0,
          retail_price: 15.0,
          ean: '4006381333931',
          brand_id: 10,
          revenue_group_id: 20,
          is_core_part: false,
          core_charge_net: 0,
        },
      },
    );

    const updateCall = tx.catalogItem.update.mock.calls[0]?.[0];
    expect(updateCall.data.name).toBeUndefined();
    expect(updateCall.data.ean).toBe('4006381333931');
    expect(tx.externalIdMapping.upsert).toHaveBeenCalled();
  });

  it('rejects a unit change on a booked item with CATALOG_ITEM_UNIT_LOCKED (AUT-2554)', async () => {
    const tx = createTxMock();
    tx.catalogItem.findFirst.mockResolvedValue({
      id: 'item-1',
      sku: 'S-1',
      name: 'Oil',
      unit: 'pcs',
      cost_price: 5,
      retail_price: 12,
      ean: null,
      brand_id: 10,
      revenue_group_id: 20,
      specs: null,
    });
    tx.inventoryTransaction.findFirst.mockResolvedValue({ id: 'tx-1' });

    await expect(
      applyPartImportRow(tx as unknown as Prisma.TransactionClient, ctx, {
        row_no: 1,
        action: ImportRowAction.UPDATE,
        entity_id: 'item-1',
        external_id: 'P-001',
        normalized_json: {
          external_id: 'P-001',
          sku: 'S-1',
          name: 'Oil',
          unit: 'kg',
          retail_price: 12,
        },
      }),
    ).rejects.toMatchObject({ response: { code: 'CATALOG_ITEM_UNIT_LOCKED' } });
    expect(tx.catalogItem.update).not.toHaveBeenCalled();
  });

  it('keeps the unit of a booked item and updates the row when fill_empty_only skips the unit (AUT-2554)', async () => {
    const tx = createTxMock();
    const existing = {
      id: 'item-1',
      sku: 'S-1',
      name: 'Oil',
      unit: 'pcs',
      cost_price: 5,
      retail_price: 12,
      ean: null,
      brand_id: 10,
      revenue_group_id: 20,
      specs: null,
    };
    tx.catalogItem.findFirst.mockResolvedValue(existing);
    tx.catalogItem.update.mockResolvedValue(existing);
    tx.inventoryTransaction.findFirst.mockResolvedValue({ id: 'tx-1' });

    await applyPartImportRow(
      tx as unknown as Prisma.TransactionClient,
      {
        ...ctx,
        job: {
          ...ctx.job,
          options_json: { update_existing: true, fill_empty_only: true },
        },
      },
      {
        row_no: 1,
        action: ImportRowAction.UPDATE,
        entity_id: 'item-1',
        external_id: 'P-001',
        normalized_json: {
          external_id: 'P-001',
          sku: 'S-1',
          name: 'Oil',
          unit: 'Stk',
          retail_price: 12,
          ean: '4006381333931',
        },
      },
    );

    const data = tx.catalogItem.update.mock.calls[0]?.[0].data;
    expect(data.unit).toBeUndefined();
    expect(data.ean).toBe('4006381333931');
  });

  it.each([
    ['Stk', 'pcs'],
    ['Liter', 'l'],
  ])(
    'updates the price of a booked item stored as %s without touching the unit (AUT-3481)',
    async (stored, fileUnit) => {
      const tx = createTxMock();
      const item = {
        id: 'item-1',
        sku: 'X-1',
        name: 'Filter',
        unit: stored,
        cost_price: null,
        retail_price: 3,
        ean: null,
        brand_id: null,
        revenue_group_id: null,
        specs: null,
      };
      tx.catalogItem.findFirst.mockResolvedValue(item);
      tx.catalogItem.update.mockResolvedValue({ ...item, retail_price: 4 });
      tx.inventoryTransaction.findFirst.mockResolvedValue({ id: 'booking' });

      await applyPartImportRow(tx as unknown as Prisma.TransactionClient, ctx, {
        row_no: 1,
        action: ImportRowAction.UPDATE,
        entity_id: 'item-1',
        external_id: 'P-1',
        normalized_json: {
          external_id: 'P-1',
          sku: 'X-1',
          name: 'Filter',
          unit: fileUnit,
          retail_price: 4,
        },
      });

      const [{ data }] = tx.catalogItem.update.mock.calls[0] as [
        { data: Record<string, unknown> },
      ];
      expect(data).toMatchObject({ retail_price: 4 });
      expect(data).not.toHaveProperty('unit');
    },
  );
});
