import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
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
          <Input
            id="invoiceDate"
            type="date"
            value={form.invoiceDate}
            onChange={(event) => {
              form.setInvoiceDate(event.target.value)
              form.queueSave({ invoiceDate: event.target.value }, true)
            }}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="dueDate">{t('purchaseBills.form.dueDate')}</Label>
          <Input
            id="dueDate"
            type="date"
            value={form.dueDate}
            onChange={(event) => {
              form.setDueDate(event.target.value)
              form.queueSave({ dueDate: event.target.value }, true)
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
