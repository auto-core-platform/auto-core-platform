import { useEffect } from 'react'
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
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { VendorCombobox } from '@/components/purchase-invoices/VendorCombobox'
import { PostingDateField } from '@/features/posting-date/PostingDateField'
import { keptPostingChoice } from '@/features/posting-date/posting-date'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import type { PurchaseBillFormModel } from '../form-model'
import { useVendorChangeConfirm } from '../hooks/useVendorChangeConfirm'
import { isDueBeforeInvoiceDate, isUnreadableAmount } from '../bill-utils'
import { PurchaseBillAmountError } from './PurchaseBillAmountError'
import { PurchaseBillDueSuggestion } from './PurchaseBillDueSuggestion'
import { SkontoText } from './SkontoText'
import { invoiceDateIssue, isDueFarAfterInvoiceDate } from '../date-plausibility'
import { DUE_DATE_NOTE_ID, DueDateFarNote, INVOICE_DATE_NOTE_ID, InvoiceDateNote } from './PurchaseBillDateNotes'
import { FieldError } from './PurchaseBillFieldError'
import { PurchaseBillNumberField } from './PurchaseBillNumberField'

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
      <Label htmlFor="vendor-combobox" className={REQUIRED_LABEL_CLASS}>
        {t('columns.vendor')}
      </Label>
      <VendorCombobox
        value={form.vendorId}
        onChange={onChange}
        triggerProps={{
          id: 'vendor-combobox',
          disabled: form.isEInvoice,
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
        disabled={form.isEInvoice}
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
  const dateIssue = invoiceDateIssue(form.invoiceDate)
  const dueFarAfter = isDueFarAfterInvoiceDate(form.invoiceDate, form.dueDate)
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
        <PurchaseBillNumberField form={form} />
        <div className="space-y-2">
          <Label htmlFor="invoiceDate">{t('purchaseBills.form.invoiceDate')}</Label>
          <DateField
            id="invoiceDate"
            value={form.invoiceDate}
            onInvalidChange={form.invalidDates.report.invoiceDate}
            onChange={(invoiceDate) => {
              form.setInvoiceDate(invoiceDate)
              const postingDate = keptPostingChoice(form.posting.choice, invoiceDate)
              form.posting.setChoice(postingDate)
              form.queueSave({ invoiceDate, postingDate }, true)
            }}
            aria-invalid={dateIssue === 'outOfRange' ? true : undefined}
            aria-describedby={dateIssue ? INVOICE_DATE_NOTE_ID : undefined}
          />
          <InvoiceDateNote issue={dateIssue} />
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
            aria-describedby={dueBeforeInvoice ? 'dueDate-error' : dueFarAfter ? DUE_DATE_NOTE_ID : undefined}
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
          <DueDateFarNote show={dueFarAfter} />
          <PurchaseBillDueSuggestion form={form} />
        </div>
        <PurchaseBillDocumentTotalField form={form} />
        <PostingDateField
          documentDate={form.invoiceDate}
          choice={form.posting.choice}
          lockDay={form.posting.lockDay}
          onInvalidChange={form.invalidDates.report.postingDate}
          onChange={(postingDate) => {
            form.posting.setChoice(postingDate)
            form.queueSave({ postingDate }, true)
          }}
        />
      </div>
      {form.skonto && (
        <p className="text-sm text-muted-foreground" data-testid="bill-skonto-hint">
          <SkontoText skonto={form.skonto} />
        </p>
      )}
    </>
  )
}
