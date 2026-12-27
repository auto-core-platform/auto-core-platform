import { useEffect, useRef } from 'react'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { uploadNewPurchaseInvoiceDocument } from '@/api/purchase-invoice-document'
import { i18n } from '@/lib/i18n'
import { toast } from 'sonner'
import { hasMissingUnitCost, hasUnreadableAmount } from '../bill-utils'
import { autoUploadPages } from '../document-file'
import { signedLineErrorKey } from '../bill-line-signs'
import { validatePurchaseBillForm } from './usePurchaseBillForm'
import type { PurchaseBillFormModel } from '../form-model'

/** Pause without a change before a complete new bill becomes a draft. */
export const AUTO_CREATE_DELAY_MS = 2000

function isCompleteBill(form: PurchaseBillFormModel): boolean {
  if (form.invalidDates.hasInvalid || signedLineErrorKey(form.lines) !== null) return false
  return validatePurchaseBillForm(
    form.vendorId,
    form.vendorInvoiceNumber,
    form.lines.length,
    hasMissingUnitCost(form.lines),
    { invoiceDate: form.invoiceDate, dueDate: form.dueDate },
    hasUnreadableAmount(form.documentTotal, form.lines),
  ).valid
}

function billKey(form: PurchaseBillFormModel): string {
  const { vendorId, vendorInvoiceNumber, invoiceDate, dueDate, posting, documentTotal, lines } = form
  return JSON.stringify([vendorId, vendorInvoiceNumber.trim(), invoiceDate, dueDate, posting.choice, documentTotal, lines])
}

/** The number is still being typed, or a dialog waits for an answer. */
function isUserBusy(): boolean {
  if (document.activeElement?.id === 'vendorInvoiceNumber') return true
  return document.querySelector('[role="dialog"], [role="alertdialog"]') !== null
}

/**
 * AUT-3262: once supplier, number and a position are there, the draft is created by itself and autosave takes over.
 * A bill is tried once per content; a failure or a similar bill leaves it to the "Create draft" button.
 */
export function usePurchaseBillAutoCreate(form: PurchaseBillFormModel) {
  const access = useAccess()
  const allowed = can(access, 'purchase.invoice.create') && can(access, 'purchase.invoice.update')
  const key = billKey(form)
  const ready = allowed && form.canAutoCreate && !form.isEdit && !form.isCreating && !form.documentBusy && isCompleteBill(form)
  const latest = useRef(form)
  const sent = useRef<{ key: string; pages: File[] } | null>(null)
  const attempted = useRef<string | null>(null)

  useEffect(() => {
    latest.current = form
  })

  // A typed part search or quantity restarts the pause too: the next position is being entered.
  const { searchQuery, newQty } = form
  useEffect(() => {
    if (!ready || attempted.current === key) return
    const run = () => {
      if (isUserBusy()) {
        timer = setTimeout(run, AUTO_CREATE_DELAY_MS)
        return
      }
      attempted.current = key
      sent.current = { key, pages: latest.current.documentFiles }
      void latest.current.handleAutoCreate()
    }
    let timer = setTimeout(run, AUTO_CREATE_DELAY_MS)
    return () => clearTimeout(timer)
  }, [ready, key, searchQuery, newQty])

  // What was entered while the draft was being created is saved as soon as it exists.
  useEffect(() => {
    const request = sent.current
    const draftId = form.initialData?.id
    if (!request || !draftId) return
    sent.current = null
    if (billKey(form) !== request.key) form.queueSave({}, true)
    const added = request.pages.length ? [] : autoUploadPages(form.documentFiles)
    if (added.length) {
      void uploadNewPurchaseInvoiceDocument(draftId, added)
        .then(() => form.setDocumentFiles((current) => (current === added ? [] : current)))
        .catch(() => {
          toast.error(i18n.t('purchaseBills.document.toast.uploadFailed', { ns: 'finance' }))
        })
    }
  })
}
