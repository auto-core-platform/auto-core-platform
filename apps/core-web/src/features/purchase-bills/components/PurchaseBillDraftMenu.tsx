import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { MoreHorizontal } from 'lucide-react'
import { useAccess } from '@/access/use-access'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { createPurchaseInvoiceDeleteDraftAction } from '@/features/actions/purchase-invoice-delete-actions'
import { usePublishCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import { PurchaseBillDeleteDialog } from './PurchaseBillDeleteDialog'
import type { PurchaseBillFormModel } from '../form-model'

/** "…" menu of an open draft: delete it and return to the list. Shares its action with Cmd+K. */
export function PurchaseBillDraftMenu({ form }: { form: PurchaseBillFormModel }) {
  const { t } = useTranslation('finance')
  const access = useAccess()
  const [open, setOpen] = useState(false)
  const { initialData, vendorInvoiceNumber, totals, isPending } = form
  const action = useMemo(() => createPurchaseInvoiceDeleteDraftAction(t), [t])
  const record = useMemo(
    () => ({ id: initialData?.id ?? '', status: initialData?.status ?? '' }),
    [initialData?.id, initialData?.status],
  )
  // Not offered in Cmd+K while the form is locked by a save conflict (AUT-3259).
  const locked = Boolean(form.conflict)
  const actionList = useMemo(() => (locked ? [] : [action]), [action, locked])
  const runContext = useMemo(() => ({ run: () => setOpen(true) }), [])
  usePublishCurrentRecordActions('purchase_bill', record, actionList, runContext, access, vendorInvoiceNumber)

  if (!initialData || !action.isAllowed(access) || !action.isEnabled(record)) return null

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" size="icon" className="max-md:h-11 max-md:w-11" aria-label={t('purchaseBills.delete.menu')}>
            <MoreHorizontal className="h-4 w-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem
            className="text-destructive focus:text-destructive max-md:min-h-11"
            disabled={isPending}
            onSelect={() => action.run(record, runContext)}
          >
            {action.icon ? <action.icon className="mr-2 h-4 w-4" /> : null}
            {action.label}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <PurchaseBillDeleteDialog
        target={
          open && !locked
            ? {
                id: initialData.id,
                number: vendorInvoiceNumber,
                vendorName: initialData.vendor?.name,
                amount: totals?.grandTotal ?? null,
                hasEInvoice: Boolean(initialData.supplier_e_invoice_receipt_id),
              }
            : null
        }
        onClose={() => setOpen(false)}
        onBeforeDelete={() => {
          form.clearPendingSave()
          form.abortInFlightSave()
        }}
        onDeleted={form.onCancel}
      />
    </>
  )
}
