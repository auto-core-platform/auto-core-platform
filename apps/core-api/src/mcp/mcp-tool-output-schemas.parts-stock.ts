import {
  LABOR_TIME_AMBIGUITIES,
  LABOR_TIME_SOURCES,
} from '../labor/labor-resolve.helpers.js';
import {
  LocationType,
  PurchaseOrderStatus,
  VehicleInventoryRole,
  VehicleStockStatus,
} from '@prisma/client';
import { z } from 'zod';
import { MCP_CATALOG_ITEM_TYPES } from './mcp-catalog-read.mapper.js';
import {
  idString,
  nullableIdString,
  nonEmptyString,
  nullableString,
  count,
  decimalString,
  nullableDecimalString,
  isoDateTime,
  nullableIsoDateTime,
  isoDateOnly,
  totalCursorMeta,
  camelOffsetMeta,
  keysetPageShape,
  cursorPageShape,
  offsetPageShape,
  truncatedMarkerShape,
  optionalShape,
  resultOf,
  locationRow,
} from './mcp-tool-output-schemas.shared.js';

const purchaseOrderVendor = z.object({ id: idString, name: nonEmptyString });

const purchaseOrderListRow = z.object({
  id: idString,
  number: nonEmptyString,
  status: z.enum(PurchaseOrderStatus),
  vendor: purchaseOrderVendor,
  ordered_at: isoDateTime,
  total_net: decimalString,
});

const catalogListRow = z.object({
  id: idString,
  sku: nonEmptyString,
  name: nonEmptyString,
  type: z.enum(MCP_CATALOG_ITEM_TYPES),
  unit: nonEmptyString,
  price_net: decimalString,
  make_brand_id: z.number().int().nullable().optional(),
  standard_aw: decimalString.optional(),
  time_source: z.enum(LABOR_TIME_SOURCES).optional(),
  time_ambiguity: z.enum(LABOR_TIME_AMBIGUITIES).optional(),
  time_candidates: z
    .array(
      z.object({
        fitment_id: nullableIdString,
        standard_aw: decimalString,
        make: nullableString,
        model: nullableString,
        year_from: z.number().int().nullable(),
        year_to: z.number().int().nullable(),
        engine_code: nullableString,
      }),
    )
    .optional(),
  rate_source: z.enum(['PRICE_GROUP', 'OPERATION']).optional(),
});

const brandLink = z.object({ id: z.number().int(), name: z.string() });

const stockBinSummaryFields = {
  bin_id: nullableIdString,
  bin_label: nullableString,
};

const stockBinLevelRow = z.object({
  location_id: idString,
  name: z.string(),
  code: z.string(),
  quantity_on_hand: z.number(),
  quantity_reserved: z.number(),
  quantity_available: z.number(),
});

const searchPartsInventoryRow = z.object({
  id: idString,
  catalog_item_id: idString,
  sku: nonEmptyString,
  name: z.string(),
  brand: z.string(),
  brand_id: z.number().int().nullable(),
  price: z.number(),
  status: z.enum(['IN_STOCK', 'OUT_OF_STOCK', 'SUPERSEDED']),
  quantity_available: z.number(),
  unit: nonEmptyString,
  warehouse_location: z.string().nullable(),
  ...stockBinSummaryFields,
});

const searchPartsCatalogLabor = z.object({
  id: idString,
  code: nonEmptyString,
  description: z.string(),
  standardAw: z.number().nullable(),
  timeSource: z.enum(LABOR_TIME_SOURCES),
  ambiguityReason: z.enum(LABOR_TIME_AMBIGUITIES).optional(),
  candidates: z
    .array(
      z.object({
        fitmentId: nullableIdString,
        standardAw: z.number(),
        standardHours: z.number(),
        make: nullableString,
        model: nullableString,
        yearFrom: z.number().int().nullable(),
        yearTo: z.number().int().nullable(),
        engineCode: nullableString,
      }),
    )
    .optional(),
  hourlyRate: z.number(),
  categoryName: nullableString,
});

const searchPartsCatalogPart = z.object({
  id: idString,
  catalog_item_id: nullableIdString,
  supplierPartNumber: z.string(),
  oemNumber: nullableString,
  description: z.string(),
  brand: z.string().nullable(),
  quantityOnHand: z.number(),
  quantityFree: z.number(),
  binLocation: nullableString,
  costPrice: z.number().nullable(),
  retailPrice: z.number().nullable(),
  supersededBy: z
    .object({
      catalogItemId: idString,
      supplierPartNumber: z.string(),
      quantityOnHand: z.number(),
    })
    .optional(),
  ...stockBinSummaryFields,
});

const catalogSearchMeta = z.object({
  laborCount: count,
  partCount: count,
  limit: count,
});

/**
 * search_parts returns the inventory list, or the workshop catalog when given an order ID.
 * The two bodies have different keys, so superRefine accepts either one.
 */
const searchPartsResult = z
  .object({
    ...optionalShape({
      data: z.array(searchPartsInventoryRow),
      meta: z.union([camelOffsetMeta, catalogSearchMeta]),
      labor: z.array(searchPartsCatalogLabor),
      parts: z.array(searchPartsCatalogPart),
    }),
    ...optionalShape(truncatedMarkerShape),
  })
  .superRefine((value, ctx) => {
    if (value.__truncated__ === true) {
      return;
    }
    const inventory =
      value.data !== undefined &&
      value.meta !== undefined &&
      value.labor === undefined;
    const catalog = value.labor !== undefined && value.parts !== undefined;
    if (!inventory && !catalog) {
      ctx.addIssue({
        code: 'custom',
        message:
          'search_parts returns data and meta, or labor and parts with an order',
      });
    }
  });

const stockAgeRow = z.object({
  id: idString,
  make: z.string(),
  model: z.string(),
  year: z.number().int(),
  vin: nullableString,
  plate: nullableString,
  inventory_role: z.enum(VehicleInventoryRole),
  stock_status: z.enum(VehicleStockStatus).nullable(),
  days_in_stock: count.nullable(),
  missing_stock_in_date: z.boolean(),
  stock_in_date: nullableString,
  age_bucket: nullableString,
  // Absent without vehicle_stock.cost.read.
  cost_basis: nullableDecimalString.optional(),
  asking_price: decimalString,
  location: nullableString,
});

const marginReportRow = z.object({
  id: idString,
  sale_number: nonEmptyString,
  vehicle_id: idString,
  make: z.string(),
  model: z.string(),
  year: z.number().int(),
  invoice_date: nonEmptyString,
  // Set on a credit note minus row (negative amounts).
  credit_note_number: nullableString,
  sale_price: decimalString,
  cost_basis_snapshot: nullableDecimalString,
  gross_margin_eur: nullableDecimalString,
  gross_margin_percent: nullableDecimalString,
  days_to_sell: count.nullable(),
  margin_taxed: z.boolean(),
});

const reportPeriod = z
  .object({ from: isoDateOnly, to: isoDateOnly })
  .nullable();

const catalogPriceHistoryRow = z.object({
  at: isoDateTime,
  old_cost: nullableDecimalString,
  new_cost: nullableDecimalString,
  old_retail: nullableDecimalString,
  new_retail: nullableDecimalString,
  import_job_id: nullableString,
});

const marginRuleRow = z.object({
  id: idString,
  scope: z.object({
    brand: brandLink.nullable(),
    revenue_group: brandLink.nullable(),
    cost_min: nullableDecimalString,
    cost_max: nullableDecimalString,
  }),
  markup: z.object({
    percent: nullableDecimalString,
    use_supplier_rrp: z.boolean(),
  }),
  rounding: nonEmptyString,
});

const priceListRow = z.object({
  id: idString,
  name: nonEmptyString,
  vendor: purchaseOrderVendor.nullable(),
  valid_from: nullableIsoDateTime,
  items_count: count,
});

const binRow = z.object({
  id: idString,
  name: z.string(),
  code: z.string(),
  type: z.enum(LocationType),
  parent: locationRow.nullable(),
});

const purchaseOrderLine = z.object({
  id: idString,
  part: z.object({ id: idString, sku: z.string(), name: z.string() }),
  quantity_ordered: decimalString,
  quantity_received: decimalString,
  unit_cost_net: decimalString,
  line_net: decimalString,
});

const stockSummaryTotals = z.object({
  over_90_count: count,
  over_90_cost_basis: decimalString.optional(),
  bucket_counts: z.record(z.string(), count),
});

export const mcpPartsStockOutputSchemas = {
  search_parts: searchPartsResult,
  get_stock_level: resultOf({
    catalog_item_id: idString.optional(),
    sku: nonEmptyString,
    name: z.string(),
    brand: z.string(),
    original_sku: z.string().optional(),
    suggested_sku: z.string().optional(),
    quantity_on_hand: z.number(),
    quantity_reserved: z.number(),
    quantity_available: z.number(),
    is_superseded: z.boolean(),
    bins: z.array(stockBinLevelRow),
    ...stockBinSummaryFields,
  }),
  get_vehicle_stock_age_report: resultOf({
    site_id: idString,
    period: reportPeriod,
    data: z.array(stockAgeRow),
    totals: stockSummaryTotals,
    meta: totalCursorMeta,
  }),
  get_vehicle_stock_margin_report: resultOf({
    site_id: idString,
    period: reportPeriod,
    data: z.array(marginReportRow),
    totals: z.object({
      count,
      gross_margin_known_count: count,
      gross_margin_unknown_count: count,
      gross_margin_total: decimalString,
      gross_margin_average: nullableDecimalString,
      gross_margin_percent_average: nullableDecimalString,
      sale_price_total: decimalString,
      sale_price_average: nullableDecimalString,
      cost_basis_total: decimalString,
      cost_basis_average: nullableDecimalString,
      days_to_sell_average: nullableDecimalString,
    }),
    meta: totalCursorMeta,
  }),
  list_bins: resultOf(offsetPageShape(binRow)),
  list_purchase_orders: resultOf(keysetPageShape(purchaseOrderListRow)),
  get_purchase_order: resultOf({
    id: idString,
    number: nonEmptyString,
    status: z.enum(PurchaseOrderStatus),
    currency: z.literal('EUR'),
    ordered_at: isoDateTime,
    vendor: purchaseOrderVendor,
    totals: z.object({ net: decimalString }),
    receipts: z.object({
      movement_count: count,
      last_received_at: nullableIsoDateTime,
    }),
    lines: z.array(purchaseOrderLine),
    lines_total: count,
    lines_truncated: z.boolean(),
  }),
  list_vendors: resultOf({
    ...keysetPageShape(
      z.object({ id: idString, name: nonEmptyString, active: z.boolean() }),
    ),
    meta: totalCursorMeta,
  }),
  list_catalog_items: resultOf(cursorPageShape(catalogListRow)),
  get_catalog_item: resultOf({
    id: idString,
    sku: nonEmptyString,
    name: nonEmptyString,
    type: z.literal('part'),
    unit: nonEmptyString,
    ean: nullableString,
    active: z.boolean(),
    superseded_by: z
      .object({ id: idString, sku: nonEmptyString, name: nonEmptyString })
      .nullable(),
    brand: brandLink.nullable(),
    tax_class: z
      .object({
        revenue_group_id: z.number().int(),
        name: nonEmptyString,
        tax_rate: decimalString,
      })
      .nullable(),
    price_net: decimalString,
    cost_price: nullableDecimalString,
    oem_numbers: z.array(z.string()),
    default_bin: z
      .object({
        location_id: idString,
        code: z.string(),
        name: z.string(),
        quantity_on_hand: z.number(),
      })
      .nullable(),
    default_vendor: z
      .object({
        vendor_id: idString,
        name: nonEmptyString,
        vendor_article_no: z.string(),
        last_cost: nullableDecimalString,
        last_rrp: nullableDecimalString,
      })
      .nullable(),
    price_history: z.array(catalogPriceHistoryRow),
  }),
  list_price_lists: resultOf(cursorPageShape(priceListRow)),
  list_margin_rules: resultOf(cursorPageShape(marginRuleRow)),
};
