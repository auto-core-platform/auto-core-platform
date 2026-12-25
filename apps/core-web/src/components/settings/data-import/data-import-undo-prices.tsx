import { useTranslation } from "react-i18next";

import type {
  ImportUndoPreviewResponse,
  ImportUndoRowPreview,
} from "@/api/imports";
import { formatCurrency } from "@/lib/format";

/** "EK 11,00 € → 10,00 €" for cost and retail price of one price-list article. */
export function UndoPriceLine({ row }: { row: ImportUndoRowPreview }) {
  const { t } = useTranslation("settings");
  const change = row.priceChange;
  if (!change) return null;

  if (row.action === "CREATE") {
    return (
      <span className="text-xs text-muted-foreground">
        {t("dataImport.undo.prices.removed")}
      </span>
    );
  }

  if (change.offerOnly) {
    return (
      <span className="text-xs text-muted-foreground">
        {t("dataImport.dryRun.offerOnlyBadge")}
      </span>
    );
  }

  return (
    <span className="flex flex-wrap gap-x-3 text-xs text-muted-foreground tabular-nums">
      <span>
        {t("dataImport.undo.prices.cost")} {formatCurrency(change.currentCost)} →{" "}
        {formatCurrency(change.previousCost)}
      </span>
      <span>
        {t("dataImport.undo.prices.retail")}{" "}
        {formatCurrency(change.currentRetail)} →{" "}
        {formatCurrency(change.previousRetail)}
      </span>
    </span>
  );
}

/** Price-list preview: what the undo restores or removes, article by article. */
export function UndoPriceSection({
  preview,
}: {
  preview: ImportUndoPreviewResponse;
}) {
  const { t } = useTranslation("settings");
  const rows = [...preview.restorations, ...preview.deletions].filter(
    (row) => row.priceChange,
  );
  if (rows.length === 0) return null;
  const total = preview.counts.toRestore + preview.counts.toDelete;

  return (
    <div className="space-y-2" data-testid="undo-price-section">
      <h4 className="text-sm font-medium flex flex-wrap items-center gap-1.5">
        <span>{t("dataImport.undo.prices.title")}</span>
        {rows.length < total ? (
          <span className="text-xs text-muted-foreground font-normal">
            {t("dataImport.undo.shownOfTotal", { shown: rows.length, total })}
          </span>
        ) : null}
      </h4>
      <ul className="divide-y divide-border rounded-md border border-border bg-card max-h-52 overflow-y-auto">
        {rows.map((row) => (
          <li key={`price-${row.rowNumber}`} className="p-2 flex flex-col gap-0.5">
            <span className="text-xs font-medium break-words">
              {row.displayName || `#${row.rowNumber}`}
            </span>
            <UndoPriceLine row={row} />
          </li>
        ))}
      </ul>
    </div>
  );
}
