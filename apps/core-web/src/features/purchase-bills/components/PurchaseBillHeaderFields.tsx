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
import type { PurchaseBillFormErrorKey } from '../hooks/usePurchaseBillForm'
import { useVendorChangeConfirm } from '../hooks/useVendorChangeConfirm'
import { isDueBeforeInvoiceDate, isUnreadableAmount } from '../bill-utils'
import { PurchaseBillAmountError } from './PurchaseBillAmountError'
import { SkontoText } from './SkontoText'

function FieldError({ id, messageKey }: { id: string; messageKey?: PurchaseBillFormErrorKey }) {
  const { t } = useTranslation('finance')
  if (!messageKey) return null
  return (
    <p id={id} role="alert" className="text-sm text-destructive">
      {t(messageKey)}
    </p>
  )
}

const REQUIRED_LABEL = "after:ml-1 after:text-destructive after:content-['*']"

function PurchaseBillVendorField({
  form,
  onChange,
}: {
  form: PurchaseBillFormModel
  onChange: (vendorId: string) => void
}) {
  const { t } = useTranslation('finance')
  return (
    <div className="space-y-2 max-w-md">
      <Label htmlFor="vendor-combobox" className={REQUIRED_LABEL}>
        {t('columns.vendor')}
      </Label>
      <VendorCombobox
        value={form.vendorId}
        onChange={onChange}
        triggerProps={{
          id: 'vendor-combobox',
          'aria-required': true,
          'aria-invalid': form.requiredErrors.vendor ? true : undefined,
          'aria-describedby': form.requiredErrors.vendor ? 'vendor-combobox-error' : undefined,
          className: 'aria-[invalid=true]:border-destructive',
        }}
      />
      <FieldError id="vendor-combobox-error" messageKey={form.requiredErrors.vendor} />
    </div>
  )
}

/** The gross amount of the paper bill; unreadable text is marked at the field (AUT-3252). */
function PurchaseBillDocumentTotalField({ form }: { form: PurchaseBillFormModel }) {
  const { t } = useTranslation('finance')
  const unreadable = isUnreadableAmount(form.documentTotal)
  return (
    <div className="space-y-2">
      <Label htmlFor="documentTotal">{t('purchaseBills.form.documentTotal')}</Label>
      <Input
        id="documentTotal"
        type="text"
        inputMode="decimal"
        value={form.documentTotal}
        placeholder="0,00"
        aria-invalid={unreadable ? true : undefined}
        aria-describedby={unreadable ? 'documentTotal-error' : undefined}
        className="aria-[invalid=true]:border-destructive max-md:min-h-11"
        onChange={(event) => {
          form.setDocumentTotal(event.target.value)
          form.queueSave({ documentTotal: event.target.value })
        }}
      />
      {unreadable && <PurchaseBillAmountError id="documentTotal-error" />}
    </div>
  )
}

export function PurchaseBillHeaderFields({ form }: { form: PurchaseBillFormModel }) {
  const { t } = useTranslation('finance')
  useEffect(() => {
    void ensureNamespaceLoaded('finance')
  }, [])

  const vendorChange = useVendorChangeConfirm(form.vendorId, form.lines.length, form.applyVendorChange)
  const dueBeforeInvoice = isDueBeforeInvoiceDate(form.invoiceDate, form.dueDate)
  const [checkedNumber, setCheckedNumber] = useState('')
  const duplicate = useDuplicateBillNumber(
    form.vendorId,
    checkedNumber,
    form.initialData?.id,
  ).data

  return (
    <>
      <PurchaseBillVendorField form={form} onChange={vendorChange.handleVendorChange} />
      <AlertDialog open={Boolean(vendorChange.pendingVendorId)} onOpenChange={(open) => !open && vendorChange.cancelVendorChange()}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('purchaseBills.form.changeVendorTitle')}</AlertDialogTitle>
            <AlertDialogDescription>{t('purchaseBills.form.changeVendorConfirm')}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="max-md:min-h-11">{t('actions.cancel')}</AlertDialogCancel>
            <AlertDialogAction className="max-md:min-h-11" onClick={vendorChange.confirmVendorChange}>
              {t('purchaseBills.form.changeVendorAction')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        <div className="space-y-2">
          <Label htmlFor="vendorInvoiceNumber" className={REQUIRED_LABEL}>
            {t('purchaseBills.form.vendorBillNumber')}
          </Label>
          <Input
            id="vendorInvoiceNumber"
            maxLength={64}
            value={form.vendorInvoiceNumber}
            onChange={(event) => {
              form.setVendorInvoiceNumber(event.target.value)
              setCheckedNumber('')
              form.queueSave({ vendorInvoiceNumber: event.target.value })
            }}
            onBlur={(event) => setCheckedNumber(event.target.value)}
            required
            aria-invalid={duplicate || form.requiredErrors.number ? true : undefined}
            aria-describedby={
              form.requiredErrors.number
                ? 'vendorInvoiceNumber-error'
                : duplicate
                  ? 'vendorInvoiceNumber-duplicate'
                  : undefined
            }
            className="aria-[invalid=true]:border-destructive"
            placeholder={t('purchaseBills.form.vendorBillPlaceholder')}
          />
          <FieldError id="vendorInvoiceNumber-error" messageKey={form.requiredErrors.number} />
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
            onInvalidChange={form.invalidDates.report.invoiceDate}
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
            onInvalidChange={(invalid) => {
              form.invalidDates.report.dueDate(invalid)
              // An unreadable entry counts as typed, so a new invoice date does not replace it (AUT-3256).
              if (invalid) form.setDueDate(form.dueDate)
            }}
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
        <PurchaseBillDocumentTotalField form={form} />
      </div>
      {form.skonto && (
        <p className="text-sm text-muted-foreground" data-testid="bill-skonto-hint">
          <SkontoText skonto={form.skonto} />
        </p>
      )}
    </>
  )
}
