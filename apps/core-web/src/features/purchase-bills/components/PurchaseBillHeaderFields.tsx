import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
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
import { DateField } from '@/components/ui/date-field'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { VendorCombobox } from '@/components/purchase-invoices/VendorCombobox'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { useDuplicateBillNumber } from '@/api/usePurchaseBillDuplicate'
import type { PurchaseBillFormModel } from '../form-model'
import { isDueBeforeInvoiceDate } from '../bill-utils'
import { SkontoText } from './SkontoText'

export function PurchaseBillHeaderFields({ form }: { form: PurchaseBillFormModel }) {
  const { t } = useTranslation('finance')
  useEffect(() => {
    void ensureNamespaceLoaded('finance')
  }, [])

  const dueBeforeInvoice = isDueBeforeInvoiceDate(form.invoiceDate, form.dueDate)
  const [checkedNumber, setCheckedNumber] = useState('')
  const duplicate = useDuplicateBillNumber(
    form.vendorId,
    checkedNumber,
    form.initialData?.id,
  ).data

  return (
    <>
      <div className="space-y-2 max-w-md">
        <Label htmlFor="vendor-combobox">{t('columns.vendor')}</Label>
        <div id="vendor-combobox">
          <VendorCombobox value={form.vendorId} onChange={form.handleVendorChange} />
        </div>
      </div>
      <AlertDialog open={Boolean(form.pendingVendorId)} onOpenChange={(open) => !open && form.cancelVendorChange()}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('purchaseBills.form.changeVendorTitle')}</AlertDialogTitle>
            <AlertDialogDescription>{t('purchaseBills.form.changeVendorConfirm')}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="max-md:min-h-11">{t('actions.cancel')}</AlertDialogCancel>
            <AlertDialogAction className="max-md:min-h-11" onClick={form.confirmVendorChange}>
              {t('purchaseBills.form.changeVendorAction')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        <div className="space-y-2">
          <Label htmlFor="vendorInvoiceNumber">{t('purchaseBills.form.vendorBillNumber')}</Label>
          <Input
            id="vendorInvoiceNumber"
            value={form.vendorInvoiceNumber}
            onChange={(event) => {
              form.setVendorInvoiceNumber(event.target.value)
              setCheckedNumber('')
              form.queueSave({ vendorInvoiceNumber: event.target.value })
            }}
            onBlur={(event) => setCheckedNumber(event.target.value)}
            aria-invalid={duplicate ? true : undefined}
            aria-describedby={duplicate ? 'vendorInvoiceNumber-duplicate' : undefined}
            placeholder={t('purchaseBills.form.vendorBillPlaceholder')}
          />
          {duplicate && (
            <p
              id="vendorInvoiceNumber-duplicate"
              role="alert"
              className="text-sm text-destructive"
              data-testid="vendor-bill-duplicate-hint"
            >
              {t('purchaseBills.form.duplicateBillNumber')}{' '}
              <Link
                to={`/purchase-bills/${duplicate.id}`}
                className="inline-flex min-h-11 items-center font-medium underline"
              >
                {t('purchaseBills.form.duplicateBillOpen')}
              </Link>
            </p>
          )}
        </div>
        <div className="space-y-2">
          <Label htmlFor="invoiceDate">{t('purchaseBills.form.invoiceDate')}</Label>
          <DateField
            id="invoiceDate"
            value={form.invoiceDate}
            onChange={(invoiceDate) => {
              form.setInvoiceDate(invoiceDate)
              form.queueSave({ invoiceDate }, true)
            }}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="dueDate">{t('purchaseBills.form.dueDate')}</Label>
          <DateField
            id="dueDate"
            value={form.dueDate}
            onChange={(dueDate) => {
              form.setDueDate(dueDate)
              form.queueSave({ dueDate }, true)
            }}
            aria-invalid={dueBeforeInvoice ? true : undefined}
            aria-describedby={dueBeforeInvoice ? 'dueDate-error' : undefined}
          />
          {dueBeforeInvoice && (
            <p
              id="dueDate-error"
              role="alert"
              className="text-sm text-destructive"
              data-testid="due-before-invoice-hint"
            >
              {t('purchaseBills.form.dueBeforeInvoiceDate')}
            </p>
          )}
        </div>
        <div className="space-y-2">
          <Label htmlFor="documentTotal">{t('purchaseBills.form.documentTotal')}</Label>
          <Input
            id="documentTotal"
            type="text"
            inputMode="decimal"
            value={form.documentTotal}
            placeholder="0,00"
            onChange={(event) => {
              form.setDocumentTotal(event.target.value)
              form.queueSave({ documentTotal: event.target.value })
            }}
          />
        </div>
      </div>
      {form.skonto && (
        <p className="text-sm text-muted-foreground" data-testid="bill-skonto-hint">
          <SkontoText skonto={form.skonto} />
        </p>
      )}
    </>
  )
}
