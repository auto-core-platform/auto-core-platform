import { ChevronDown, ChevronRight } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { ImportJobRow } from "@/api/imports";

import {
  formatImportValue,
  importReadValues,
  importValueLabel,
} from "./data-import-row-values";
import type { ImportEntityTypeUi } from "./import-field-labels";

type RecordProps = {
  row: ImportJobRow;
  entityType: ImportEntityTypeUi;
};

const PRICE_FIELDS = [
  ["cost_price", "dataImport.dryRun.record.costPrice"],
  ["retail_price", "dataImport.dryRun.record.retailPrice"],
] as const;

/** Purchase and sales price of a price list row, old → new when it changes. */
function PriceLine({ row }: { row: ImportJobRow }) {
  const { t } = useTranslation("settings");
  const normalized = (row.normalized ?? {}) as Record<string, unknown>;
  return (
    <div
      data-testid={`dry-run-prices-${row.row_no}`}
      className="space-y-0.5 text-xs"
    >
      {PRICE_FIELDS.map(([field, labelKey]) => {
        const next = normalized[field];
        if (typeof next !== "number") return null;
        const change = row.changes?.find((entry) => entry.field === field);
        return (
          <div key={field} className="whitespace-nowrap">
            {t(labelKey)}{" "}
            {change ? `${formatImportValue(t, field, change.old)} → ` : ""}
            {formatImportValue(t, field, next)}
          </div>
        );
      })}
    </div>
  );
}

/** The changed fields of an update row, old → new. */
function Changes({ row, entityType }: RecordProps) {
  const { t } = useTranslation("settings");
  const changes = (row.changes ?? []).filter(
    (change) =>
      entityType !== "SUPPLIER_PRICE_LIST" ||
      !PRICE_FIELDS.some(([field]) => field === change.field),
  );
  if (changes.length === 0) return null;
  return (
    <ul
      data-testid={`dry-run-changes-${row.row_no}`}
      className="space-y-0.5 text-xs"
    >
      {changes.map((change) => (
        <li key={change.field}>
          <span className="text-muted-foreground">
            {importValueLabel(t, entityType, change.field) ??
              t("dataImport.dryRun.record.otherField")}
            :
          </span>{" "}
          {formatImportValue(t, change.field, change.old)} →{" "}
          {formatImportValue(t, change.field, change.new)}
        </li>
      ))}
    </ul>
  );
}

/** Name of the record with the switch for all read values, plus prices and changes. */
export function DryRunRecordCell(
  props: RecordProps & { expanded: boolean; onToggle: () => void },
) {
  const { t } = useTranslation("settings");
  const { row } = props;
  const Chevron = props.expanded ? ChevronDown : ChevronRight;
  return (
    <>
      <button
        type="button"
        data-action-exempt="ui-state"
        aria-expanded={props.expanded}
        onClick={props.onToggle}
        className="flex min-h-11 min-w-11 items-center gap-1 text-left font-medium"
      >
        <Chevron className="h-4 w-4 shrink-0" aria-hidden />
        <span className="break-words">
          {row.record_label ??
            t("dataImport.dryRun.record.row", { row: row.row_no })}
        </span>
      </button>
      {props.entityType === "SUPPLIER_PRICE_LIST" ? (
        <PriceLine row={row} />
      ) : null}
      <Changes row={row} entityType={props.entityType} />
    </>
  );
}

/** All values read from the file for one row. */
export function DryRunReadValues({ row, entityType }: RecordProps) {
  const { t } = useTranslation("settings");
  const values = importReadValues(t, entityType, row);
  if (values.length === 0) {
    return (
      <p className="text-xs text-muted-foreground">
        {t("dataImport.dryRun.record.noValues")}
      </p>
    );
  }
  return (
    <dl
      data-testid={`dry-run-values-${row.row_no}`}
      className="grid max-w-xl grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-xs"
    >
      {values.map((value) => (
        <div key={value.field} className="contents">
          <dt className="text-muted-foreground">{value.label}</dt>
          <dd className="break-words">{value.text}</dd>
        </div>
      ))}
    </dl>
  );
}
