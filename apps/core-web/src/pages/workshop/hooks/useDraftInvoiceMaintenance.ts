import { useCallback, useState, type Dispatch, type SetStateAction } from 'react'
import { toast } from 'sonner'
import { useTranslation } from 'react-i18next'

import { useDiscardDraftInvoice, useRegenerateDraftInvoice } from '@/api/invoices'
import { draftNotApprovedToast } from '@/features/workshop/estimate-not-approved'
import { extraWorkConflictOf, requestExtraWork } from '@/features/workshop/extra-work'
import { RecallBillingCancelled } from '@/features/workshop/recall-billing'
import { getErrorMessage } from '@/lib/error-utils'

/** The invoice the checkout works on: the order's, or the draft just created before the order refetch links it. */
export function useCheckoutInvoiceLink(
  order: { id: string; invoice?: { id: string } | null; billing_round?: number } | undefined,
) {
  const [checkoutInvoiceIdOverride, setCheckoutInvoiceIdOverride] = useState<string | null>(null)
  // AUT-4049: a new billing round (full credit, supplementary billing) forgets the earlier draft.
  const [seenRound, setSeenRound] = useState(order?.billing_round)
  if (seenRound !== order?.billing_round) {
    setSeenRound(order?.billing_round)
    setCheckoutInvoiceIdOverride(null)
  }
  const activeInvoiceId = order?.invoice?.id ?? checkoutInvoiceIdOverride
  const maintenance = useDraftInvoiceMaintenance(activeInvoiceId, order, setCheckoutInvoiceIdOverride)
  return { activeInvoiceId, setCheckoutInvoiceIdOverride, ...maintenance }
}

/** AUT-2422: regenerate or discard the workshop draft invoice from the checkout and Cmd+K. */
function useDraftInvoiceMaintenance(
  invoiceId: string | null | undefined,
  order: { id: string } | undefined,
  setInvoiceOverride: Dispatch<SetStateAction<string | null>>,
) {
  const orderId = order?.id
  const { t } = useTranslation('workshop')
  const regenerate = useRegenerateDraftInvoice()
  const discard = useDiscardDraftInvoice()
  const { mutateAsync: regenerateAsync } = regenerate
  const { mutateAsync: discardAsync } = discard

  const handleRegenerateDraft = useCallback(async () => {
    if (!invoiceId) return
    const run = async (): Promise<void> => {
      try {
        await regenerateAsync(invoiceId)
        toast.success(t('checkout.toast.draftRegenerated'))
      } catch (error: unknown) {
        if (error instanceof RecallBillingCancelled) return
        // AUT-3871: declined or unconfirmed extra work is asked about first, then the draft is rebuilt.
        const conflict = orderId ? extraWorkConflictOf(error) : null
        if (orderId && conflict) {
          void requestExtraWork({ orderId, conflict, resume: () => void run() })
          return
        }
        toast.error(getErrorMessage(error, t('checkout.toast.draftRegenerateFailed')), draftNotApprovedToast(error))
      }
    }
    await run()
  }, [invoiceId, orderId, regenerateAsync, t])

  const handleDiscardDraft = useCallback(async () => {
    if (!invoiceId) return
    try {
      await discardAsync({ invoiceId, orderId })
      setInvoiceOverride(null)
      toast.success(t('checkout.toast.draftDiscarded'))
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('checkout.toast.draftDiscardFailed')))
    }
  }, [invoiceId, orderId, discardAsync, setInvoiceOverride, t])

  return {
    handleRegenerateDraft,
    handleDiscardDraft,
    draftMaintenancePending: regenerate.isPending || discard.isPending,
  }
}
