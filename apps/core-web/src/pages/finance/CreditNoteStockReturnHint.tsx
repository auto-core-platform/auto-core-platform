import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Alert, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { formatQuantity } from "@/lib/format";
import {
  buildStockReturnPath,
  type StockReturnLine,
} from "@/lib/credit-note-stock-return";

/** Notice on a finalized credit note: credited stock items are not rebooked automatically. */
export function CreditNoteStockReturnHint({
  lines,
  canBook,
}: {
  lines: StockReturnLine[];
  canBook: boolean;
}) {
  const { t } = useTranslation("finance");
  if (lines.length === 0) return null;

  return (
    <Alert data-testid="credit-note-stock-return-hint">
      <AlertTitle as="h3">
        {t(
          canBook
            ? "creditNotes.detail.stockReturn.title"
            : "creditNotes.detail.stockReturn.readOnlyTitle",
        )}
      </AlertTitle>
      <ul className="mt-2 space-y-2">
        {lines.map((line) => (
          <li
            key={line.itemId}
            className="flex flex-wrap items-center justify-between gap-2"
          >
            <span>
              {canBook
                ? `${formatQuantity(line.quantity)} × ${line.description}`
                : t("creditNotes.detail.stockReturn.readOnlyLine", {
                    item: `${formatQuantity(line.quantity)} × ${line.description}`,
                  })}
            </span>
            {canBook && (
              <Button variant="outline" size="sm" className="min-h-11" asChild>
                <Link to={buildStockReturnPath(line)}>
                  {t("creditNotes.detail.stockReturn.action")}
                </Link>
              </Button>
            )}
          </li>
        ))}
      </ul>
    </Alert>
  );
}
