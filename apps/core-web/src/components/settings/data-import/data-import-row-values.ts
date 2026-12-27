import type { TFunction } from "i18next";

import type { ImportJobRow } from "@/api/imports";
import { formatImportFieldLabel } from "@/lib/i18n/enum-labels";
import { i18n } from "@/lib/i18n";
import { formatCurrency, formatIsoDateOnly, formatNumber } from "@/lib/format";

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
  "amount",
]);

/** Columns whose label differs from the wizard's field key. */
const WIZARD_LABEL_KEYS: Record<string, string> = {
  standard_hours: "standard_aw",
  body: "notes",
  revenue_group_id: "revenue_group_code",
  brand_id: "make",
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
  if (i18n.exists(own, { ns: "settings" }))
    return t(own as "dataImport.dryRun.fields.quantity");
  const wizard = WIZARD_LABEL_KEYS[field] ?? field;
  const label = formatImportFieldLabel(entityType, wizard);
  return label.startsWith("importField.") ? null : label;
}

export function formatImportValue(
  t: TFunction<"settings">,
  field: string,
  value: RowValue,
): string {
  if (value === null || value === undefined || value === "") return "—";
  if (typeof value === "boolean") {
    return value
      ? t("dataImport.dryRun.record.yes")
      : t("dataImport.dryRun.record.no");
  }
  if (typeof value === "number") {
    if (MONEY_FIELDS.has(field)) return formatCurrency(value);
    return field.includes("year") ? String(value) : formatNumber(value);
  }
  if (/^\d{4}-\d{2}-\d{2}/.test(value)) return formatIsoDateOnly(value);
  const code = `dataImport.dryRun.values.${field}.${value}`;
  return i18n.exists(code, { ns: "settings" })
    ? t(code as "dataImport.dryRun.values.type.PRIVATE")
    : value;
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
    if (!isScalar(value) || value === "") return [];
    const label = importValueLabel(t, entityType, field);
    return label
      ? [{ field, label, text: formatImportValue(t, field, value) }]
      : [];
  });
}
