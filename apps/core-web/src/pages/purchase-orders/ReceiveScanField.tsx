import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { ScanBarcodeIcon } from "lucide-react";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import type { ReceiveEntry, ScanFeedback } from "./useReceiveEntry";

function ScanMessage({ feedback }: { feedback: ScanFeedback | null }) {
  const { t } = useTranslation("finance");
  if (!feedback) return null;
  const text =
    feedback.kind === "added"
      ? t("purchaseOrders.detail.receiveDialog.scanAdded", { item: feedback.item, quantity: feedback.quantity })
      : feedback.kind === "complete"
        ? t("purchaseOrders.detail.receiveDialog.scanComplete", { item: feedback.item })
        : t("purchaseOrders.detail.receiveDialog.scanUnknown", { code: feedback.code });
  return (
    <p
      role={feedback.kind === "added" ? "status" : "alert"}
      data-testid="receive-scan-message"
      className={cn("break-words text-sm font-medium", feedback.kind !== "added" && "text-destructive")}
    >
      {text}
    </p>
  );
}

/** "Teil scannen oder suchen" (AUT-3300): typing filters the lines, Enter counts the scanned part up by 1. */
export function ReceiveScanField({ entry }: { entry: ReceiveEntry }) {
  const { t } = useTranslation("finance");
  const label = t("purchaseOrders.detail.receiveDialog.scanLabel");
  const inputRef = useRef<HTMLInputElement>(null);
  // A scanner types where the cursor is: it starts here.
  useEffect(() => inputRef.current?.focus(), []);
  // Stays in sight while a scan jumps down to its line, so its message is read.
  return (
    <div className="sticky top-0 z-10 space-y-1 bg-background py-1">
      <div className="relative">
        <ScanBarcodeIcon
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
        />
        <Input
          ref={inputRef}
          type="text"
          autoComplete="off"
          enterKeyHint="done"
          aria-label={label}
          placeholder={label}
          className="min-h-11 pl-9"
          value={entry.query}
          onChange={(event) => entry.search(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter") return;
            event.preventDefault();
            entry.scan(event.currentTarget.value);
            // Text that stays is selected, so the next scan replaces it instead of adding to it.
            event.currentTarget.select();
          }}
        />
      </div>
      <ScanMessage feedback={entry.feedback} />
      {entry.query.trim() && entry.visibleItems.length === 0 && !entry.feedback ? (
        <p className="text-sm text-muted-foreground">{t("purchaseOrders.detail.receiveDialog.noMatch")}</p>
      ) : null}
    </div>
  );
}
