import { useCallback } from "react";
import { useTranslation } from "react-i18next";

import { useStartSupplementaryBilling } from "@/api/invoices";
import { useAskFirst } from "./useAskFirst";

/** AUT-4049: "Nachberechnen" asks first, then reopens the invoiced order. */
export function useSupplementaryBilling(orderId: string) {
  const { t } = useTranslation("workshop");
  const { mutateAsync, isPending } = useStartSupplementaryBilling();
  const start = useCallback(() => mutateAsync(orderId), [mutateAsync, orderId]);

  return { ...useAskFirst(start, t("billingNotice.supplementaryFailed")), isPending };
}
