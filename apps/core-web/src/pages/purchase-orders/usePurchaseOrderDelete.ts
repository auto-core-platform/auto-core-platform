import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { useDeletePurchaseOrder } from "@/api/purchase-orders";
import { getErrorMessage } from "@/lib/error-utils";

/** Deletes the open draft order after the registry confirm, then returns to the list. */
export function usePurchaseOrderDelete(orderId: string | undefined) {
  const { t } = useTranslation("finance");
  const navigate = useNavigate();
  const { mutateAsync: deleteOrder } = useDeletePurchaseOrder();
  return useCallback(async () => {
    if (!orderId) return;
    try {
      await deleteOrder(orderId);
      toast.success(t("purchaseOrders.list.deleted"));
      navigate("/purchase-orders");
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t("purchaseOrders.list.deleteFailed")));
    }
  }, [deleteOrder, navigate, orderId, t]);
}
