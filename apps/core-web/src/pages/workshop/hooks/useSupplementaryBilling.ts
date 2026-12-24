import { useCallback, useState } from "react";
import { toast } from "sonner";
import { useTranslation } from "react-i18next";

import { useStartSupplementaryBilling } from "@/api/invoices";
import { getErrorMessage } from "@/lib/error-utils";

/** AUT-4049: "Nachberechnen" asks first, then reopens the invoiced order. */
export function useSupplementaryBilling(orderId: string) {
  const { t } = useTranslation("workshop");
  const { mutateAsync, isPending } = useStartSupplementaryBilling();
  const [isOpen, setOpen] = useState(false);
  const request = useCallback(() => setOpen(true), []);

  const confirm = useCallback(async () => {
    try {
      await mutateAsync(orderId);
    } catch (error: unknown) {
      toast.error(
        getErrorMessage(error, t("billingNotice.supplementaryFailed")),
      );
    }
    setOpen(false);
  }, [mutateAsync, orderId, t]);

  return { isOpen, setOpen, request, confirm, isPending };
}
