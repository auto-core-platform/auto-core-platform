import { getSessionInspectionContext } from "@/lib/i18n/inspection-wording";
import type { TFunction } from "i18next";

import type { ImportJobRow } from "@/api/imports";
import { formatImportFieldLabel } from "@/lib/i18n/enum-labels";
import { i18n } from "@/lib/i18n";
import {
  formatCurrency,
  formatIsoDateOnly,
  formatIsoMonth,
  formatNumber,
  formatQuantity,
} from "@/lib/format";

import type { ImportEntityTypeUi } from "./import-field-labels";

type RowValue = string | number | boolean | null | undefined;

const MONEY_FIELDS = new Set([
  "cost_price",
  "retail_price",
  "rrp",
  "credit_limit",
  "core_charge_net",
  "hourly_rate",
  "internal_cost",
  "fixed_price_net",
  "unit_price",
  "unit_cost",
  "line_value",
  "purchase_price",
  "net_value",
  "amount",
  "original_amount",
  "remaining_amount",
]);

/** The planners send these as decimal strings ("4.000"). */
const QUANTITY_FIELDS = new Set([
  "quantity",
  "existing_quantity",
  "delta",
  "min_stock",
  "refill_to",
]);

/** Internal ids: the names behind them show in the changes of an update row. */
const ID_FIELDS = new Set(["brand_id", "revenue_group_id", "category_id"]);

/**
 * Where the label of a code value lives, per field; the first existing key wins. Only `settings`
 * and `enums`: other namespaces are not loaded on the settings routes.
 */
const CODE_LABEL_KEYS: Record<string, string[]> = {
  type: ["settings:dataImport.dryRun.values.type", "enums:vehicleNoticeType"],
  status: ["settings:dataImport.dryRun.values.status", "enums:status"],
  season: ["enums:status"],
  inventory_role: ["settings:dataImport.dryRun.vehicleStock.roles"],
  tax_basis: ["settings:dataImport.dryRun.vehicleStock.bases"],
  doc_type: ["enums:legacyDocumentType"],
  ...Object.fromEntries(
    [
      "salutation",
      "block_level",
      "payment_mode",
      "rim_type",
      "category",
      "item_type",
      "seller_type",
      "unit",
    ].map((field) => [field, [`settings:dataImport.dryRun.values.${field}`]]),
  ),
};

function codeLabel(field: string, value: string): string {
  const key = (CODE_LABEL_KEYS[field] ?? [])
    .map((prefix) => `${prefix}.${value}`)
    .find((candidate) => i18n.exists(candidate));
  return key
    ? (i18n.t as (key: string, options: object) => string)(key, {
        context: getSessionInspectionContext(),
      })
    : value;
}

/** Columns whose label differs from the wizard's field key. */
const WIZARD_LABEL_KEYS: Record<string, string> = {
  standard_hours: "standard_aw",
  body: "notes",
  revenue_group_id: "revenue_group_code",
  brand_id: "make",
  item_type: "doc_type",
  category: "cost_category",
};

/**
 * The column name of a stored or read value, or null for a key without a label (internal ids and
 * flags are not shown).
 */
export function importValueLabel(
  t: TFunction<"settings">,
  entityType: ImportEntityTypeUi,
  field: string,
): string | null {
  if (field.startsWith("custom_fields."))
    return field.slice("custom_fields.".length);
  const own = `dataImport.dryRun.fields.${field}`;
  // The monthly file names its quantity "Abgang", not "Menge".
  const usesWizardLabel = entityType === "PART_SITE_MONTHLY_QUANTITY";
  if (!usesWizardLabel && i18n.exists(own, { ns: "settings" }))
    return t(own as "dataImport.dryRun.fields.quantity");
  // Labor files name the make only in the fitment column.
  const wizard =
    field === "make" && entityType === "LABOR_OPERATION"
      ? "fitment_make"
      : (WIZARD_LABEL_KEYS[field] ?? field);
  const label = formatImportFieldLabel(entityType, wizard);
  return label.startsWith("importField.") ? null : label;
}

export function formatImportValue(
  t: TFunction<"settings">,
  field: string,
  value: RowValue,
  currency?: unknown,
): string {
  if (value === null || value === undefined || value === "") return "—";
  if (typeof value === "boolean") {
    return value
      ? t("dataImport.dryRun.record.yes")
      : t("dataImport.dryRun.record.no");
  }
  if (MONEY_FIELDS.has(field)) {
    return formatCurrency(
      value,
      typeof currency === "string" && currency ? currency : undefined,
    );
  }
  if (QUANTITY_FIELDS.has(field)) return formatQuantity(value);
  if (typeof value === "number") {
    return field.includes("year") ? String(value) : formatNumber(value);
  }
  if (/^\d{4}-\d{2}-\d{2}($|T)/.test(value)) return formatIsoDateOnly(value);
  // Only the month column: a part number can look the same.
  if (field === "month") return formatIsoMonth(value);
  return codeLabel(field, value);
}

export type ImportReadValue = { field: string; label: string; text: string };

function isScalar(value: unknown): value is string | number | boolean {
  return ["string", "number", "boolean"].includes(typeof value);
}

/** Every value read from the file for this row that has a column name. */
export function importReadValues(
  t: TFunction<"settings">,
  entityType: ImportEntityTypeUi,
  row: ImportJobRow,
): ImportReadValue[] {
  const normalized = (row.normalized ?? {}) as Record<string, unknown>;
  const custom = (normalized.custom_fields ?? {}) as Record<string, unknown>;
  const entries = [
    ...Object.entries(normalized),
    ...Object.entries(custom).map(
      ([key, value]) => [`custom_fields.${key}`, value] as const,
    ),
  ];
  return entries.flatMap(([field, value]) => {
    if (!isScalar(value) || value === "" || ID_FIELDS.has(field)) return [];
    const label = importValueLabel(t, entityType, field);
    return label
      ? [
          {
            field,
            label,
            text: formatImportValue(t, field, value, normalized.currency),
          },
        ]
      : [];
  });
}
