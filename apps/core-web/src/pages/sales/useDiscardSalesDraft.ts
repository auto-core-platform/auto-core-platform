import { useCallback } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import { useDiscardDraftInvoice } from "@/api/invoices"
import { salesOrderKeys } from "@/api/sales-orders"
import { getErrorMessage } from "@/lib/error-utils"

/** Discards a sales order draft and refreshes the order it came from (AUT-3316). */
export function useDiscardSalesDraft(onDiscarded?: () => void) {
  const { t } = useTranslation("sales")
  const queryClient = useQueryClient()
  const { mutateAsync, isPending } = useDiscardDraftInvoice()
  const discard = useCallback(
    async (invoice: { id: string }) => {
      try {
        await mutateAsync({ invoiceId: invoice.id })
      } catch (error: unknown) {
        toast.error(getErrorMessage(error, t("invoices.draft.discardFailed")))
        return
      }
      void queryClient.invalidateQueries({ queryKey: salesOrderKeys.all })
      toast.success(t("invoices.draft.discarded"))
      onDiscarded?.()
    },
    [mutateAsync, queryClient, onDiscarded, t],
  )
  return { discard, isPending }
}
