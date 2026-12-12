import { MoreHorizontal, Trash2 } from "lucide-react";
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
type DeleteRecord = Parameters<DetailActions["remove"]["isEnabled"]>[0];
type DeleteContext = Parameters<DetailActions["remove"]["run"]>[1];

/** "…" menu of the order detail: draft delete (touch-reachable counterpart of the list's context menu). */
export function PurchaseOrderMoreMenu({
  action,
  record,
  runContext,
  access,
}: {
  action: DetailActions["remove"];
  record: DeleteRecord;
  runContext: DeleteContext;
  access: Access;
}) {
  const { t } = useTranslation("finance");
  if (!action.isAllowed(access) || !action.isEnabled(record)) return null;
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
        <DropdownMenuItem
          data-action-id={action.id}
          className="min-h-11 text-destructive focus:text-destructive"
          onSelect={() => executeEntityAction(action, record, runContext)}
        >
          <Trash2 aria-hidden="true" />
          {t("purchaseOrders.detail.deleteDraft")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
