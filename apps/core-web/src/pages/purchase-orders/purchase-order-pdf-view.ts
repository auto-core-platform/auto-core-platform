import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { fetchPurchaseOrderPdf } from "@/api/purchase-orders";
import { triggerBlobDownload } from "@/lib/download";
import { getErrorMessage } from "@/lib/error-utils";

/** Opens the order PDF in a new tab (download when the browser blocks the tab). */
async function viewPurchaseOrderPdf(
  order: { id: string; order_number: string },
  language: string | undefined,
  failedMessage: string,
): Promise<void> {
  const tab = window.open("", "_blank");
  try {
    const blob = await fetchPurchaseOrderPdf(order.id, language?.startsWith("en") ? "en" : "de");
    if (!tab) {
      triggerBlobDownload(blob, `${order.order_number}.pdf`);
      return;
    }
    const url = URL.createObjectURL(blob);
    tab.location.href = url;
    // The tab has loaded the file by then; release the blob.
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
  } catch (error: unknown) {
    tab?.close();
    toast.error(getErrorMessage(error, failedMessage));
  }
}

/** Handler for the "PDF ansehen" action (page menu and Cmd+K): UI language and error text come from the finance namespace. */
export function usePurchaseOrderPdfView() {
  const { t, i18n } = useTranslation("finance");
  const language = i18n.language;
  return useCallback(
    (order: { id: string; order_number: string }) =>
      viewPurchaseOrderPdf(order, language, t("purchaseOrders.detail.pdfFailed")),
    [language, t],
  );
}
