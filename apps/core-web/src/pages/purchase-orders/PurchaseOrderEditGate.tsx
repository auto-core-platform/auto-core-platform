import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { ENTITY_ACTION_IDS } from "@/features/actions/entity-action";
import type { PurchaseOrderEditAccess } from "./usePurchaseOrderEditAccess";

export function PurchaseOrderEditGate({
  access,
}: {
  access: PurchaseOrderEditAccess;
}) {
  const { t } = useTranslation("finance");

  // A completed order says so in the header badge ("Abgeschlossen"): no second note here.
  if (access.readOnly) {
    if (!access.cancelled) return null;
    return (
      <p
        className="px-1 text-sm text-muted-foreground"
        data-testid="po-read-only-note"
      >
        {t("purchaseOrders.detail.readOnlyCancelled")}
      </p>
    );
  }
  if (!access.canUnlock) return null;

  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="max-sm:min-h-11"
        data-testid="po-edit-order"
        data-action-id={ENTITY_ACTION_IDS.purchaseOrderEdit}
        onClick={() => access.setConfirmOpen(true)}
      >
        {t("purchaseOrders.detail.editOrder")}
      </Button>
      <AlertDialog open={access.confirmOpen} onOpenChange={access.setConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t("purchaseOrders.detail.editOrderConfirm.title")}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t("purchaseOrders.detail.editOrderConfirm.warning")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="max-sm:min-h-11">
              {t("actions.cancel")}
            </AlertDialogCancel>
            <AlertDialogAction
              className="max-sm:min-h-11"
              onClick={access.unlock}
            >
              {t("purchaseOrders.detail.editOrderConfirm.confirm")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
