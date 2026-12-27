import { ImportRowAction, Prisma } from '@prisma/client';
import { normalizeImportUnit } from './import-german-values.js';
import { parseGermanNumber } from './number-parse.util.js';
import {
  findMatchingMarginRule,
  retailFromCost,
  roundPrice,
  type MarginRuleItem,
} from '../margin-rule/retail-from-cost.util.js';
import type { TaxRateResolver } from '../margin-rule/margin-tax-rate.js';
import { rrpPrices } from './supplier-price-list-rrp.js';
import {
  CATALOG_ITEM_NAME_MAX_LENGTH,
  CATALOG_ITEM_SKU_MAX_LENGTH,
} from '../inventory/dto/inventory-item-text.js';
import { IMPORT_ERROR_CODES } from './import.constants.js';
import { assessImportPrices } from './import-price-check.js';
import {
  brandToAssign,
  unconfirmedBrandRow,
  withBrandFields,
} from './supplier-price-list-brand-confirm.js';
import {
  claimFileNumber,
  claimFilePart,
  duplicateInFileIssue,
  unknownBrandPartIssue,
  matchSupplierRow,
  missingBrandIssue,
  newPartSku,
  resolveRowBrand,
  type RowBrand,
  type SupplierRowMatch,
} from './supplier-price-list-brand.js';
import {
  PART_SCOPE,
  planSupplierOfferRow,
  setsPartPrice,
  type SupplierOffer,
} from './supplier-price-list-main-supplier.js';
import type {
  DryRunRowResult,
  ImportJobOptions,
  ImportRowIssue,
  NormalizedSupplierPriceListRow,
  SupplierPriceListPreviewRow,
} from './import.types.js';
import {
  fitsUnitPrice,
  roundUnitPriceNumber,
} from '../common/utils/unit-price.js';

export type SupplierPriceListCatalogItem = {
  id: string;
  sku: string;
  name: string;
  cost_price: number | null;
  retail_price: number;
  ean?: string | null;
  brand_id?: number | null;
  revenue_group_id?: number | null;
};

export type SupplierPriceListMatchContext = {
  catalogItemByEan: Map<string, SupplierPriceListCatalogItem>;
  /** Parts by the upper-cased supplier article number; two brands may share a number. */
  catalogItemsByVendorArticleNo: Map<string, SupplierPriceListCatalogItem[]>;
  catalogItemBySku: Map<string, SupplierPriceListCatalogItem>;
  catalogItemById?: Map<string, SupplierPriceListCatalogItem>;
  brandByName?: Map<string, { id: number; name: string }>;
  marginRules?: MarginRuleItem[];
  /** VAT rate by revenue group; without it prices are treated as VAT free. */
  taxRateFor?: TaxRateResolver;
  priceJumpThresholdPercent?: number;
  articleNoSeenInFile?: Map<string, number>;
  /** Brand chosen for a file without a brand column. */
  fileBrandId?: number | null;
  /** The supplier delivers several brands, so every row needs one. */
  requireBrand?: boolean;
  /** Own numbers that earlier rows of the file create. */
  plannedSkus?: Set<string>;
  /** Parts without a brand that an earlier row of the file gives one. */
  claimedBrandByItemId?: Map<string, number>;
  /** Brand of the first new part planned with each EAN. */
  plannedEanBrands?: Map<string, RowBrand>;
  /** Brands whose parts have another main supplier than the importing one. */
  otherSupplierBrandIds?: Set<number>;
  offerByVendorArticleNo?: Map<string, SupplierOffer>;
};

function cellValue(
  record: Record<string, string>,
  mapping: Record<string, string>,
  field: string,
): string {
  const column = mapping[field];
  if (column && record[column] !== undefined) {
    return record[column]?.trim() ?? '';
  }
  return record[field]?.trim() ?? '';
}

/** Excel rewrites long numbers as "4,00612E+12", which is no longer the EAN. */
const EXCEL_NUMBER_NOTATION = /^\d+([.,]\d+)?E\+?\d+$/i;

function unreadableValueWarnings(
  ean: string | null,
  rawRrp: string,
  rrp: number | null,
): ImportRowIssue[] {
  const warnings: ImportRowIssue[] = [];
  if (ean && EXCEL_NUMBER_NOTATION.test(ean)) {
    warnings.push({
      code: IMPORT_ERROR_CODES.EAN_EXCEL_NOTATION,
      message: 'EAN steht in Zahlenschreibweise von Excel',
      field: 'ean',
    });
  }
  if (rawRrp.length > 0 && rrp === null) {
    warnings.push({
      code: IMPORT_ERROR_CODES.RRP_UNREADABLE,
      message: 'UVP ist nicht lesbar',
      field: 'rrp',
    });
  }
  return warnings;
}

function unknownBrandWarning(
  brand: RowBrand,
  context: SupplierPriceListMatchContext,
  warnings: ImportRowIssue[],
): void {
  if (brand.name === null || brand.id !== null || !context.brandByName) return;
  warnings.push({
    code: IMPORT_ERROR_CODES.UNKNOWN_BRAND,
    message: `Unbekannte Marke '${brand.name}'`,
    field: 'brand',
  });
}

function errorRow(
  rowNo: number,
  externalId: string | null,
  issue: ImportRowIssue,
  warnings: ImportRowIssue[],
): DryRunRowResult {
  return {
    row_no: rowNo,
    external_id: externalId,
    action: ImportRowAction.ERROR,
    entity_id: null,
    errors: [issue],
    warnings,
    normalized: null,
  };
}

/** Brand check, duplicate check and part match of one row. */
function identifyPart(
  rowNo: number,
  row: NormalizedSupplierPriceListRow,
  context: SupplierPriceListMatchContext,
):
  | { issue: ImportRowIssue }
  | {
      brand: RowBrand;
      match: Exclude<SupplierRowMatch, { kind: 'error' }>;
    } {
  const brand = resolveRowBrand(row, context);
  const missing = missingBrandIssue(brand, context);
  if (missing) return { issue: missing };

  const priorRow =
    context.articleNoSeenInFile &&
    claimFileNumber(
      brand,
      row.supplier_article_no,
      context.articleNoSeenInFile,
      rowNo,
    );
  if (priorRow !== undefined) return { issue: duplicateInFileIssue(priorRow) };

  const match = matchSupplierRow(row, brand, context);
  return match.kind === 'error' ? { issue: match.issue } : { brand, match };
}

/** The "price per" values a supplier list may use. */
const PRICE_PER_VALUES: Record<string, number> = {
  '': 1,
  '1': 1,
  '10': 10,
  '100': 100,
  '1000': 1000,
  '1.000': 1000,
};

/**
 * Cost of one piece: the listed price divided by "price per". A result with more than
 * 4 decimals is an error, never rounded silently (AUT-3264).
 */
function readUnitCost(
  rawCost: string,
  rawPer: string,
  issues: ImportRowIssue[],
): number | null {
  const listed = parseGermanNumber(rawCost);
  if (listed === null || listed <= 0) {
    issues.push({
      code: IMPORT_ERROR_CODES.INVALID_COST_PRICE,
      message: 'Gültiger Einkaufspreis ist erforderlich (muss positiv sein)',
      field: 'cost_price',
    });
    return null;
  }
  const per = PRICE_PER_VALUES[rawPer];
  if (per === undefined) {
    issues.push({
      code: IMPORT_ERROR_CODES.INVALID_PRICE_PER,
      message: '"Preis je" muss 1, 10, 100 oder 1000 sein',
      field: 'price_per',
    });
    return null;
  }
  const cost = new Prisma.Decimal(listed).div(per);
  if (!fitsUnitPrice(cost)) {
    issues.push({
      code: IMPORT_ERROR_CODES.COST_PRICE_TOO_PRECISE,
      message:
        'Der Einkaufspreis je Stück darf höchstens 4 Nachkommastellen haben',
      field: 'cost_price',
    });
    return null;
  }
  return cost.toNumber();
}

export function normalizeSupplierPriceListRow(
  record: Record<string, string>,
  mapping: Record<string, string>,
  options?: ImportJobOptions,
): {
  row: NormalizedSupplierPriceListRow | null;
  issues: ImportRowIssue[];
  warnings: ImportRowIssue[];
} {
  void options;
  const issues: ImportRowIssue[] = [];
  const warnings: ImportRowIssue[] = [];

  const supplierArticleNo = cellValue(record, mapping, 'supplier_article_no');
  if (!supplierArticleNo) {
    issues.push({
      code: IMPORT_ERROR_CODES.SUPPLIER_ARTICLE_NO_REQUIRED,
      message: 'Lieferanten-Artikelnummer ist erforderlich',
      field: 'supplier_article_no',
    });
  } else if (supplierArticleNo.length > CATALOG_ITEM_SKU_MAX_LENGTH) {
    issues.push({
      code: IMPORT_ERROR_CODES.SUPPLIER_ARTICLE_NO_TOO_LONG,
      message: `Lieferanten-Artikelnummer darf höchstens ${CATALOG_ITEM_SKU_MAX_LENGTH} Zeichen haben`,
      field: 'supplier_article_no',
    });
  }

  const description = cellValue(record, mapping, 'description');
  if (!description) {
    issues.push({
      code: IMPORT_ERROR_CODES.DESCRIPTION_REQUIRED,
      message: 'Beschreibung ist erforderlich',
      field: 'description',
    });
  } else if (description.length > CATALOG_ITEM_NAME_MAX_LENGTH) {
    issues.push({
      code: IMPORT_ERROR_CODES.DESCRIPTION_TOO_LONG,
      message: `Beschreibung darf höchstens ${CATALOG_ITEM_NAME_MAX_LENGTH} Zeichen haben`,
      field: 'description',
    });
  }

  const cost = readUnitCost(
    cellValue(record, mapping, 'cost_price'),
    cellValue(record, mapping, 'price_per'),
    issues,
  );

  const rawEan = cellValue(record, mapping, 'ean');
  const ean = rawEan.length > 0 ? rawEan : null;

  const rawBrand = cellValue(record, mapping, 'brand');
  const brand = rawBrand.length > 0 ? rawBrand : null;

  const rawRrp = cellValue(record, mapping, 'rrp');
  const rrp = rawRrp.length > 0 ? parseGermanNumber(rawRrp) : null;

  const rawUnit = cellValue(record, mapping, 'unit');
  const unit = rawUnit.length > 0 ? normalizeImportUnit(rawUnit) : 'pcs';

  warnings.push(...unreadableValueWarnings(ean, rawRrp, rrp));

  if (issues.length > 0) {
    return { row: null, issues, warnings };
  }

  const row: NormalizedSupplierPriceListRow = {
    supplier_article_no: supplierArticleNo,
    ean,
    description,
    brand,
    cost_price: cost!,
    rrp,
    unit,
  };

  return { row, issues: [], warnings };
}

export function planSupplierPriceListDryRunRow(
  rowNo: number,
  row: NormalizedSupplierPriceListRow | null,
  context: SupplierPriceListMatchContext,
  options?: ImportJobOptions,
  warnings: ImportRowIssue[] = [],
  errors: ImportRowIssue[] = [],
): DryRunRowResult {
  const rowWarnings = [...warnings];
  const rowErrors = [...errors];

  if (!row) {
    return {
      row_no: rowNo,
      external_id: null,
      action: ImportRowAction.ERROR,
      entity_id: null,
      errors: rowErrors,
      warnings: rowWarnings,
      normalized: null,
    };
  }

  if (!row.supplier_article_no || !row.supplier_article_no.trim()) {
    return {
      row_no: rowNo,
      external_id: null,
      action: ImportRowAction.ERROR,
      entity_id: null,
      errors: [
        {
          code: IMPORT_ERROR_CODES.SUPPLIER_ARTICLE_NO_REQUIRED,
          message: 'Lieferanten-Artikelnummer ist erforderlich',
          field: 'supplier_article_no',
        },
      ],
      warnings: rowWarnings,
      normalized: null,
    };
  }

  if (
    row.cost_price == null ||
    !Number.isFinite(row.cost_price) ||
    row.cost_price <= 0
  ) {
    return {
      row_no: rowNo,
      external_id: row.supplier_article_no,
      action: ImportRowAction.ERROR,
      entity_id: null,
      errors: [
        {
          code: IMPORT_ERROR_CODES.INVALID_COST_PRICE,
          message: 'Gültiger Einkaufspreis ist erforderlich',
          field: 'cost_price',
        },
      ],
      warnings: rowWarnings,
      normalized: null,
    };
  }

  const identified = identifyPart(rowNo, row, context);
  if ('issue' in identified) {
    return errorRow(
      rowNo,
      row.supplier_article_no,
      identified.issue,
      rowWarnings,
    );
  }
  const { brand, match } = identified;
  const matchedItem = match.kind === 'match' ? match.item : null;
  const matchMethod = match.kind === 'match' ? match.method : null;
  unknownBrandWarning(brand, context, rowWarnings);
  const unknownBrand = unknownBrandPartIssue(matchedItem, brand, context);
  if (unknownBrand) {
    return errorRow(rowNo, row.supplier_article_no, unknownBrand, rowWarnings);
  }

  const assignBrandId = brandToAssign(matchedItem, brand, context);
  if (assignBrandId !== null && options?.confirm_unbranded_brand !== true) {
    return unconfirmedBrandRow(rowNo, row, matchedItem!, brand, rowWarnings);
  }
  if (assignBrandId !== null) {
    context.claimedBrandByItemId?.set(matchedItem!.id, assignBrandId);
  }
  const priorPartRow =
    matchedItem &&
    context.articleNoSeenInFile &&
    claimFilePart(
      matchedItem,
      row.supplier_article_no,
      context.articleNoSeenInFile,
      rowNo,
    );
  if (typeof priorPartRow === 'number') {
    const issue = duplicateInFileIssue(priorPartRow);
    return errorRow(rowNo, row.supplier_article_no, issue, rowWarnings);
  }

  const brandId = matchedItem?.brand_id ?? brand.id;

  if (matchedItem && !setsPartPrice(context, brandId, options)) {
    return withBrandFields(
      planSupplierOfferRow(
        { rowNo, row, item: matchedItem, matchMethod },
        context,
        rowWarnings,
        options,
      ),
      brand,
      assignBrandId,
    );
  }

  const newPart =
    match.kind === 'none'
      ? newPartSku(
          row,
          brand,
          match.takenBy,
          context,
          options?.create_new_catalog_items === true,
        )
      : { sku: null };
  if ('issue' in newPart) {
    return errorRow(rowNo, row.supplier_article_no, newPart.issue, rowWarnings);
  }

  const revenueGroupId = matchedItem?.revenue_group_id ?? null;

  const newCost = roundUnitPriceNumber(row.cost_price);

  const marginRules = context.marginRules ?? [];
  const rrp = rrpPrices(row.rrp, revenueGroupId, context, options);
  const calculatedRetail = retailFromCost(newCost, row.rrp, marginRules, {
    brandId,
    revenueGroupId,
    taxRatePercent: rrp.taxRate,
    rrpIsNet: options?.rrp_is_net,
  });

  let newRetail: number;
  if (calculatedRetail !== null) {
    newRetail = calculatedRetail;
  } else {
    // No price from the engine: either no rule matched, or the matched rule needs a
    // UVP (use_supplier_rrp) and the row has none and no markup fallback.
    const matchedRule = findMatchingMarginRule(newCost, marginRules, {
      brandId,
      revenueGroupId,
    });
    const rrpMissingForRule =
      matchedRule?.use_supplier_rrp === true &&
      (row.rrp == null || row.rrp <= 0);

    if (matchedItem) {
      newRetail = Math.round(matchedItem.retail_price * 100) / 100;
      if (rrpMissingForRule) {
        rowWarnings.push({
          code: IMPORT_ERROR_CODES.RRP_MISSING_FOR_MARGIN_RULE,
          message:
            'Keine UVP vorhanden und kein Aufschlag definiert; bestehender Verkaufspreis bleibt unverändert',
          field: 'rrp',
        });
      }
    } else {
      // Sales prices are stored in cents, the cost keeps 4 decimals (AUT-3264).
      newRetail = rrp.net ?? roundPrice(newCost);
      if (rrpMissingForRule) {
        rowWarnings.push({
          code: IMPORT_ERROR_CODES.RRP_MISSING_FOR_MARGIN_RULE,
          message:
            'Keine UVP vorhanden und kein Aufschlag definiert; Verkaufspreis wird auf den Einkaufspreis gesetzt',
          field: 'rrp',
        });
      }
    }
  }

  const oldCost =
    matchedItem?.cost_price != null
      ? roundUnitPriceNumber(matchedItem.cost_price)
      : null;
  const oldRetail =
    matchedItem != null
      ? Math.round(matchedItem.retail_price * 100) / 100
      : null;

  const thresholdPercent =
    options?.price_jump_threshold_percent ??
    context.priceJumpThresholdPercent ??
    20;

  let costChangePercent: number | null = null;
  let retailChangePercent: number | null = null;
  let priceJumpFlagged = false;

  if (oldCost != null && oldCost > 0) {
    costChangePercent =
      Math.round(((newCost - oldCost) / oldCost) * 10000) / 100;
    if (Math.abs(costChangePercent) > thresholdPercent) {
      priceJumpFlagged = true;
    }
  }

  if (oldRetail != null && oldRetail > 0 && newRetail != null) {
    retailChangePercent =
      Math.round(((newRetail - oldRetail) / oldRetail) * 10000) / 100;
    if (Math.abs(retailChangePercent) > thresholdPercent) {
      priceJumpFlagged = true;
    }
  }

  if (priceJumpFlagged) {
    rowWarnings.push({
      code: IMPORT_ERROR_CODES.PRICE_JUMP_EXCEEDED,
      message: `Preissprung überschreitet Schwellenwert von ${thresholdPercent}%`,
      field:
        costChangePercent != null &&
        Math.abs(costChangePercent) > thresholdPercent
          ? 'cost_price'
          : 'retail_price',
    });
  }

  let action: ImportRowAction;
  let entityId: string | null;

  if (matchedItem) {
    entityId = matchedItem.id;
    const costChanged =
      oldCost == null || Math.abs(newCost - oldCost) >= 0.00005;
    const retailChanged =
      oldRetail == null || Math.abs(newRetail - oldRetail) >= 0.005;

    if (costChanged || retailChanged) {
      action = ImportRowAction.UPDATE;
    } else {
      action = ImportRowAction.SKIP;
    }
  } else {
    entityId = null;
    if (options?.create_new_catalog_items === true) {
      action = ImportRowAction.CREATE;
    } else {
      action = ImportRowAction.SKIP;
      rowWarnings.push({
        code: IMPORT_ERROR_CODES.ARTICLE_NOT_FOUND,
        message:
          'Artikel nicht im Katalog gefunden und Neuanlage ist deaktiviert',
        field: 'supplier_article_no',
      });
    }
  }

  const writesPrices =
    action === ImportRowAction.CREATE || action === ImportRowAction.UPDATE;
  const priceAssessment = assessImportPrices(
    writesPrices ? newCost : null,
    newRetail,
    calculatedRetail !== null,
  );
  rowWarnings.push(...priceAssessment.warnings);

  const normalized: SupplierPriceListPreviewRow = {
    supplier_article_no: row.supplier_article_no,
    ean: row.ean,
    description: row.description,
    brand: row.brand,
    brand_id: brandId,
    cost_price: newCost,
    retail_price: newRetail,
    rrp: rrp.gross,
    unit: row.unit,
    old_cost_price: oldCost,
    old_retail_price: oldRetail,
    cost_change_percent: costChangePercent,
    retail_change_percent: retailChangePercent,
    price_jump_flagged: priceJumpFlagged,
    price_scope: PART_SCOPE,
    match_method: matchMethod,
    price_check: priceAssessment.check,
  };

  return withBrandFields(
    {
      row_no: rowNo,
      external_id: row.supplier_article_no,
      action,
      entity_id: entityId,
      errors: rowErrors,
      warnings: rowWarnings,
      normalized: {
        ...normalized,
        ...(newPart.sku === null ? {} : { sku: newPart.sku }),
      },
    },
    brand,
    assignBrandId,
  );
}
