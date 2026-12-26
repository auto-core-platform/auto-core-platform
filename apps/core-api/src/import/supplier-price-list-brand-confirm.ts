/** Parts without a brand (AUT-4668): a person confirms the row's brand for all of them at once. */
import { ImportRowAction } from '@prisma/client';
import { IMPORT_ERROR_CODES } from './import.constants.js';
import type { RowBrand } from './supplier-price-list-brand.js';
import type {
  SupplierPriceListCatalogItem,
  SupplierPriceListMatchContext,
} from './supplier-price-list-import.logic.js';
import type {
  DryRunRowResult,
  ImportRowIssue,
  NormalizedSupplierPriceListRow,
} from './import.types.js';

/** The brand the row would give a part that has none. */
export function brandToAssign(
  item: SupplierPriceListCatalogItem | null,
  brand: RowBrand,
  context: SupplierPriceListMatchContext,
): number | null {
  if (!item || item.brand_id != null) return null;
  return context.claimedBrandByItemId?.has(item.id) ? null : brand.id;
}

/** Until the brand is confirmed the row writes nothing: neither price nor supplier article. */
export function unconfirmedBrandRow(
  rowNo: number,
  row: NormalizedSupplierPriceListRow,
  item: SupplierPriceListCatalogItem,
  brand: RowBrand,
  warnings: ImportRowIssue[],
): DryRunRowResult {
  return {
    row_no: rowNo,
    external_id: row.supplier_article_no,
    action: ImportRowAction.SKIP,
    entity_id: item.id,
    errors: [],
    warnings: [
      ...warnings,
      {
        code: IMPORT_ERROR_CODES.PART_BRAND_UNCONFIRMED,
        message: 'Teil ohne Marke; Marke in der Vorschau bestätigen',
        field: 'brand',
      },
    ],
    normalized: { ...row, brand: brand.name, brand_unconfirmed: true },
  };
}

/** Keeps the row's brand for the apply, which refuses a part whose brand differs by then. */
export function withBrandFields(
  result: DryRunRowResult,
  brand: RowBrand,
  assignBrandId: number | null,
): DryRunRowResult {
  return {
    ...result,
    action:
      assignBrandId !== null && result.action === ImportRowAction.SKIP
        ? ImportRowAction.UPDATE
        : result.action,
    normalized: {
      ...result.normalized,
      ...(brand.id === null ? {} : { row_brand_id: brand.id }),
      ...(assignBrandId === null ? {} : { assign_brand_id: assignBrandId }),
    },
  };
}
