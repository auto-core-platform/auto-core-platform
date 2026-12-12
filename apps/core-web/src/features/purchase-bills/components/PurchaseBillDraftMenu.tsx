import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { MoreHorizontal, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { PurchaseBillDeleteDialog } from './PurchaseBillDeleteDialog'
import type { PurchaseBillFormModel } from '../form-model'

/** "…" menu of an open draft: delete it and return to the list. */
export function PurchaseBillDraftMenu({ form }: { form: PurchaseBillFormModel }) {
  const { t } = useTranslation('finance')
  const [open, setOpen] = useState(false)
  const { initialData, vendorInvoiceNumber, totals, isPending } = form
  if (!initialData) return null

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
            onSelect={() => setOpen(true)}
          >
            <Trash2 className="mr-2 h-4 w-4" />
            {t('purchaseBills.delete.title')}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <PurchaseBillDeleteDialog
        target={
          open
            ? {
                id: initialData.id,
                number: vendorInvoiceNumber,
                vendorName: initialData.vendor?.name,
                amount: totals.grandTotal,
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
