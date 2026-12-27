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
import { getLegalEntityChoice } from '../legal-entity-choice'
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
    form.documentFile !== null,
    form.isDueDateTyped,
    form.posting.choice !== null,
    form.invalidDates.hasInvalid,
    getLegalEntityChoice() !== '',
  ].some(Boolean)
}

/** AUT-3262: a new bill that is not saved yet asks before the sidebar, back/forward or a reload drops it. */
export function PurchaseBillLeaveGuard({ form }: { form: PurchaseBillFormModel }) {
  const { t } = useTranslation('finance')
  const [start] = useState<Start>(() => ({
    vendorId: form.vendorId,
    invoiceDate: form.invoiceDate,
    documentTotal: form.documentTotal,
  }))
  const [pending, setPending] = useState<(() => void) | null>(null)

  useUnsavedLeaveGuard(
    () => hasEnteredInput(form, start),
    (proceed) => setPending(() => proceed),
  )

  return (
    <AlertDialog open={pending !== null} onOpenChange={(open) => !open && setPending(null)}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('purchaseBills.leave.title')}</AlertDialogTitle>
          <AlertDialogDescription>{t('purchaseBills.leave.message')}</AlertDialogDescription>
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
