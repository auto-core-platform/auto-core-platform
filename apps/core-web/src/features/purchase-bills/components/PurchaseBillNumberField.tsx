import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { useDuplicateBillNumber, type DuplicateBillCheck } from '@/api/usePurchaseBillDuplicate'
import { billMatchAmount } from '../bill-utils'
import type { PurchaseBillFormModel } from '../form-model'
import { FieldError } from './PurchaseBillFieldError'
import { SimilarBillText } from './PurchaseBillSimilar'

const LINK = 'inline-flex min-h-11 items-center font-medium underline'

function describedBy(hasError: boolean, check: DuplicateBillCheck | undefined) {
  if (hasError) return 'vendorInvoiceNumber-error'
  if (check?.duplicate) return 'vendorInvoiceNumber-duplicate'
  return check?.similar ? 'vendorInvoiceNumber-similar' : undefined
}

function BillMatchHint({ check }: { check: DuplicateBillCheck | undefined }) {
  const { t } = useTranslation('finance')
  if (check?.duplicate) {
    return (
      <p
        id="vendorInvoiceNumber-duplicate"
        role="alert"
        className="text-sm text-destructive"
        data-testid="vendor-bill-duplicate-hint"
      >
        {t('purchaseBills.form.duplicateBillNumber')}{' '}
        <Link to={`/purchase-bills/${check.duplicate.id}`} className={LINK}>
          {t('purchaseBills.form.duplicateBillOpen')}
        </Link>
      </p>
    )
  }
  if (!check?.similar) return null
  return (
    <p id="vendorInvoiceNumber-similar" role="status" className="text-sm" data-testid="vendor-bill-similar-hint">
      <SimilarBillText match={check.similar} />{' '}
      {/* New tab: the half-entered bill stays on screen. */}
      <Link to={`/purchase-bills/${check.similar.id}`} target="_blank" rel="noopener" className={LINK}>
        {t('purchaseBills.form.duplicateBillOpen')}
      </Link>
    </p>
  )
}

/** Vendor bill number with the hint on an existing same or similar bill (AUT-1524, AUT-3253). */
export function PurchaseBillNumberField({ form }: { form: PurchaseBillFormModel }) {
  const { t } = useTranslation('finance')
  const [checkedNumber, setCheckedNumber] = useState('')
  const check = useDuplicateBillNumber({
    vendorId: form.vendorId,
    vendorInvoiceNumber: checkedNumber,
    excludeId: form.initialData?.id,
    invoiceDate: form.invoiceDate,
    amount: billMatchAmount(form.documentTotal, form.lines),
  }).data

  return (
    <div className="space-y-2">
      <Label htmlFor="vendorInvoiceNumber" className={REQUIRED_LABEL_CLASS}>
        {t('purchaseBills.form.vendorBillNumber')}
      </Label>
      <Input
        id="vendorInvoiceNumber"
        maxLength={64}
        value={form.vendorInvoiceNumber}
        disabled={form.isEInvoice}
        onChange={(event) => {
          form.setVendorInvoiceNumber(event.target.value)
          setCheckedNumber('')
          form.queueSave({ vendorInvoiceNumber: event.target.value })
        }}
        onBlur={(event) => setCheckedNumber(event.target.value)}
        required
        aria-invalid={check?.duplicate || form.requiredErrors.number ? true : undefined}
        aria-describedby={describedBy(Boolean(form.requiredErrors.number), check)}
        className="aria-[invalid=true]:border-destructive"
        placeholder={t('purchaseBills.form.vendorBillPlaceholder')}
      />
      <FieldError id="vendorInvoiceNumber-error" messageKey={form.requiredErrors.number} />
      <BillMatchHint check={check} />
    </div>
  )
}
