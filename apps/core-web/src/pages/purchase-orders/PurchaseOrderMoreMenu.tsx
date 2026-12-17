import { FileText, MoreHorizontal, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { Access } from "@/access/access";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { executeEntityAction } from "@/features/actions/entity-action";
import type { createPurchaseOrderDetailActions } from "@/features/actions/purchasing-vendor-actions";

type DetailActions = ReturnType<typeof createPurchaseOrderDetailActions>;
type OrderRecord = Parameters<DetailActions["remove"]["isEnabled"]>[0];
type RunContext = Parameters<DetailActions["remove"]["run"]>[1] &
  Parameters<DetailActions["viewPdf"]["run"]>[1];

/** "…" menu of the order detail: view the PDF, delete a draft (touch-reachable counterpart of the list's context menu). */
export function PurchaseOrderMoreMenu({
  actions,
  record,
  runContext,
  access,
}: {
  actions: Pick<DetailActions, "remove" | "viewPdf">;
  record: OrderRecord;
  runContext: RunContext;
  access: Access;
}) {
  const { t } = useTranslation("finance");
  const { remove, viewPdf } = actions;
  const canViewPdf = viewPdf.isAllowed(access) && viewPdf.isEnabled(record);
  const canRemove = remove.isAllowed(access) && remove.isEnabled(record);
  if (!canViewPdf && !canRemove) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="outline"
          size="icon"
          className="size-9 max-sm:size-11"
          aria-label={t("purchaseOrders.detail.moreActions")}
          data-testid="po-more-menu"
        >
          <MoreHorizontal aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {canViewPdf && (
          <DropdownMenuItem
            data-action-id={viewPdf.id}
            className="min-h-11"
            onSelect={() => executeEntityAction(viewPdf, record, runContext)}
          >
            <FileText aria-hidden="true" />
            {t("purchaseOrders.detail.viewPdf")}
          </DropdownMenuItem>
        )}
        {canRemove && (
          <DropdownMenuItem
            data-action-id={remove.id}
            className="min-h-11 text-destructive focus:text-destructive"
            onSelect={() => executeEntityAction(remove, record, runContext)}
          >
            <Trash2 aria-hidden="true" />
            {t("purchaseOrders.detail.deleteDraft")}
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
