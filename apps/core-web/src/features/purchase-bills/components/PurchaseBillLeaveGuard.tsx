import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { useUnsavedLeaveGuard } from '@/hooks/useUnsavedLeaveGuard'
import { hasPickedLegalEntity } from '../legal-entity-choice'
import type { PurchaseBillFormModel } from '../form-model'

type Start = Pick<PurchaseBillFormModel, 'vendorId' | 'invoiceDate' | 'documentTotal'>

/** Anything the user entered; a preset supplier or today's date alone is an empty form. */
function hasEnteredInput(form: PurchaseBillFormModel, start: Start): boolean {
  return [
    form.vendorId !== start.vendorId,
    form.invoiceDate !== start.invoiceDate,
    form.documentTotal !== start.documentTotal,
    form.vendorInvoiceNumber.trim() !== '',
    form.searchQuery.trim() !== '',
    form.lines.length > 0,
    form.documentFiles.length > 0,
    form.documentBusy,
    form.isDueDateTyped,
    form.posting.choice !== null,
    form.invalidDates.hasInvalid,
    hasPickedLegalEntity(),
  ].some(Boolean)
}

/** Asks with the given text before the sidebar, back/forward or a reload drops what `hasUnsaved` reports. */
function AskBeforeLeaving({ hasUnsaved, title, message }: { hasUnsaved: () => boolean; title: string; message: string }) {
  const { t } = useTranslation('finance')
  const [pending, setPending] = useState<(() => void) | null>(null)

  useUnsavedLeaveGuard(hasUnsaved, (proceed) => setPending(() => proceed))

  return (
    <AlertDialog open={pending !== null} onOpenChange={(open) => !open && setPending(null)}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{message}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel className="max-sm:min-h-11">{t('purchaseBills.leave.stay')}</AlertDialogCancel>
          <AlertDialogAction
            className="max-sm:min-h-11"
            onClick={() => {
              setPending(null)
              pending?.()
            }}
          >
            {t('purchaseBills.leave.discard')}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

/** AUT-3262: a new bill that is not saved yet asks before it is dropped. */
export function PurchaseBillLeaveGuard({ form }: { form: PurchaseBillFormModel }) {
  const { t } = useTranslation('finance')
  const [start] = useState<Start>(() => ({
    vendorId: form.vendorId,
    invoiceDate: form.invoiceDate,
    documentTotal: form.documentTotal,
  }))

  return (
    <AskBeforeLeaving
      hasUnsaved={() => hasEnteredInput(form, start)}
      title={t('purchaseBills.leave.title')}
      message={t('purchaseBills.leave.message')}
    />
  )
}

/** A saved bill autosaves its fields; only a document that is not uploaded yet can still be lost (AUT-3268). */
export function BillDocumentLeaveGuard({ waiting }: { waiting: boolean }) {
  const { t } = useTranslation('finance')

  return (
    <AskBeforeLeaving
      hasUnsaved={() => waiting}
      title={t('purchaseBills.leave.documentTitle')}
      message={t('purchaseBills.leave.documentMessage')}
    />
  )
}
