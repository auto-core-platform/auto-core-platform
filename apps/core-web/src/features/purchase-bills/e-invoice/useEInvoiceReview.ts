import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import {
  useAttachSupplierEInvoice,
  useCreateSupplierEInvoiceDraft,
  useRecheckSupplierEInvoice,
  useSupplierEInvoice,
  type SupplierEInvoiceConfirmCode,
  type SupplierEInvoiceDetail,
} from '@/api/supplier-e-invoices'
import { getErrorMessage } from '@/lib/error-utils'
import { requiredConfirmations, reviewStep } from './review-step'

/** The chosen supplier; before a choice only the one clear suggestion counts. */
function vendorOf(receipt: SupplierEInvoiceDetail | undefined, chosen: string | undefined): string | undefined {
  if (chosen || receipt?.vendorSuggestion !== 'ONE') return chosen
  return receipt.suggestedVendorId ?? undefined
}

/** State and steps of the review dialog of one received e-invoice. */
export function useEInvoiceReview(id: string) {
  const { t } = useTranslation('finance')
  const navigate = useNavigate()
  const [chosenVendorId, setChosenVendorId] = useState<string>()
  // Chosen by hand in this dialog, not taken over from the bill below.
  const [isVendorChosen, setIsVendorChosen] = useState(false)
  const [confirmed, setConfirmed] = useState<SupplierEInvoiceConfirmCode[]>([])
  const query = useSupplierEInvoice(id, chosenVendorId)
  const createDraft = useCreateSupplierEInvoiceDraft()
  const attach = useAttachSupplierEInvoice()
  const recheck = useRecheckSupplierEInvoice()

  const receipt = query.data
  const vendorId = vendorOf(receipt, chosenVendorId)
  const step = receipt ? reviewStep(receipt) : null
  const confirmations = receipt && step ? requiredConfirmations(receipt, step) : []

  // Attaching goes to the supplier of the bill, so its warnings and confirmations are the ones to show.
  // While another supplier loads, the shown bill is still the one of the previous supplier.
  const billVendorId = step === 'attach' && !query.isPlaceholderData ? receipt?.existingBill?.vendorId : undefined
  useEffect(() => {
    if (billVendorId && billVendorId !== vendorId) setChosenVendorId(billVendorId)
  }, [billVendorId, vendorId])

  const findBlockedReason = (): string | null => {
    if (step !== 'draft' && step !== 'attach') return null
    if (!vendorId) return t('purchaseBills.eInvoice.blocked.vendor')
    if (query.isPlaceholderData) return t('purchaseBills.eInvoice.blocked.checking')
    const isOpen = confirmations.some((code) => !confirmed.includes(code))
    return isOpen ? t('purchaseBills.eInvoice.blocked.confirm') : null
  }

  const blockedReason = findBlockedReason()
  const isPending = createDraft.isPending || attach.isPending || recheck.isPending
  // The request carries every required confirmation, so it must never start before all are ticked.
  const canSend = blockedReason === null && !isPending

  /** Opens the bill afterwards. A refused step reads the file again: someone else may have been faster. */
  const openBillAfter = async (
    request: Promise<{ purchaseInvoiceId: string }>,
    texts: { done: string; failed: string },
  ) => {
    try {
      const { purchaseInvoiceId } = await request
      toast.success(texts.done)
      navigate(`/purchase-bills/${purchaseInvoiceId}`)
    } catch (error) {
      toast.error(getErrorMessage(error, texts.failed))
      void query.refetch()
    }
  }

  return {
    query,
    receipt,
    step,
    vendorId,
    isVendorChosen,
    chooseVendor: (next: string) => {
      setChosenVendorId(next)
      setIsVendorChosen(true)
      setConfirmed([])
    },
    confirmations,
    confirmed,
    setConfirmation: (code: SupplierEInvoiceConfirmCode, checked: boolean) =>
      setConfirmed((current) => (checked ? [...current, code] : current.filter((entry) => entry !== code))),
    blockedReason,
    isPending,
    createDraft: async () => {
      if (!vendorId || !canSend) return
      await openBillAfter(createDraft.mutateAsync({ id, vendorId, confirm: confirmations }), {
        done: t('purchaseBills.eInvoice.actions.draftCreated'),
        failed: t('purchaseBills.eInvoice.actions.draftFailed'),
      })
    },
    attach: async () => {
      const bill = receipt?.existingBill
      if (!bill || !canSend) return
      const input = { id, vendorId: bill.vendorId, confirm: confirmations, purchaseInvoiceId: bill.id }
      await openBillAfter(attach.mutateAsync(input), {
        done: t('purchaseBills.eInvoice.actions.attached'),
        failed: t('purchaseBills.eInvoice.actions.attachFailed'),
      })
    },
    recheck: async () => {
      try {
        await recheck.mutateAsync(id)
        toast.success(t('purchaseBills.eInvoice.actions.rechecked'))
      } catch (error) {
        toast.error(getErrorMessage(error, t('purchaseBills.eInvoice.actions.recheckFailed')))
      }
    },
  }
}

export type EInvoiceReview = ReturnType<typeof useEInvoiceReview>
