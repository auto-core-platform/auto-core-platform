import * as React from 'react'
import { useTranslation } from 'react-i18next'
import type { Invoice } from '@/api/types'
import { CreditCauseField } from '@/components/finance/credit-cause-field'
import { CreditBalanceHint } from '@/components/finance/credit-note-balance-hint'
import { CreateCreditNoteAmountLinesTable } from '@/components/finance/create-credit-note-amount-lines-table'
import { CreateCreditNoteDiscountField } from '@/components/finance/create-credit-note-discount-field'
import { CreateCreditNotePartialLinesTable } from '@/components/finance/create-credit-note-partial-lines-table'
import type { CreditLinesForm, DialogMode, SubmitBlocker } from '@/components/finance/use-credit-lines-form'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { sumGross, sumPartialPreview } from '@/lib/credit-note-amounts'
import { formatCurrency } from '@/lib/utils'

function ReasonField({
  inputRef,
  value,
  invalid,
  dateFilled,
  onChange,
}: {
  inputRef: React.Ref<HTMLInputElement>
  value: string
  invalid: boolean
  /** The date is already filled, so the first field that needs input is the reason. */
  dateFilled: boolean
  onChange: (value: string) => void
}) {
  const { t } = useTranslation('finance')
  return (
    <>
      <Label htmlFor="credit-reason" className="after:ml-0.5 after:text-destructive after:content-['*']">
        {t('columns.reason')}
      </Label>
      <Input
        id="credit-reason"
        ref={inputRef}
        value={value}
        data-dialog-autofocus={dateFilled ? true : undefined}
        aria-required
        aria-invalid={invalid}
        aria-describedby={invalid ? 'credit-reason-error' : undefined}
        onChange={(event) => onChange(event.target.value)}
        placeholder={t('creditNotes.createDialog.reasonPlaceholder')}
      />
      {invalid ? (
        <p id="credit-reason-error" role="alert" className="text-xs text-destructive">
          {t('creditNotes.createDialog.toast.reasonRequired')}
        </p>
      ) : null}
    </>
  )
}

function QuantityError({
  blocker,
  errorRef,
}: {
  blocker: Exclude<SubmitBlocker, 'reason'> | null
  errorRef: React.Ref<HTMLParagraphElement>
}) {
  const { t } = useTranslation('finance')
  if (!blocker) return null
  return (
    <p ref={errorRef} tabIndex={-1} role="alert" className="text-xs text-destructive">
      {t(`creditNotes.createDialog.toast.${blocker}`)}
    </p>
  )
}

function CorrectionTypeField({
  mode,
  onChange,
  marginScheme,
}: {
  mode: DialogMode
  onChange: (mode: DialogMode) => void
  /** Differenzbesteuerung: full credit or gross price reduction; quantities cannot be split (AUT-2947). */
  marginScheme: boolean
}) {
  const { t } = useTranslation('finance')
  return (
    <div className="space-y-2">
      <Label>{t('creditNotes.createDialog.correctionType')}</Label>
      <Select value={mode} onValueChange={(value: DialogMode) => onChange(value)}>
        <SelectTrigger>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="FULL">{t('creditNotes.createDialog.modeFull')}</SelectItem>
          {marginScheme ? null : <SelectItem value="PARTIAL">{t('creditNotes.createDialog.modePartial')}</SelectItem>}
          <SelectItem value="AMOUNT">{t('creditNotes.createDialog.modeAmount')}</SelectItem>
        </SelectContent>
      </Select>
      {marginScheme && <p className="text-xs text-muted-foreground">{t('creditNotes.createDialog.marginSchemeHint')}</p>}
    </div>
  )
}

/** Expected gross credit shown before the draft is created; hidden until the credit context is loaded. */
export function CreditPreview({
  invoice,
  form,
  remainingLines,
}: {
  invoice: Invoice
  form: CreditLinesForm
  remainingLines: Array<{ remainingGross: string }> | undefined
}) {
  const { t } = useTranslation('finance')
  const { mode, partialLines, partialLineErrors } = form
  if (!remainingLines) return null
  const gross =
    mode === 'FULL'
      ? sumGross(remainingLines)
      : mode === 'AMOUNT'
        ? form.amount.previewGross
        : sumPartialPreview(partialLines, partialLineErrors)

  return (
    <div className="space-y-1">
      <p className="text-sm font-semibold" data-testid="credit-note-preview-gross">
        {t('creditNotes.createDialog.previewGross', { amount: formatCurrency(gross) })}
      </p>
      <CreditBalanceHint invoice={invoice} previewGross={gross} />
    </div>
  )
}

type CreditLinesFieldsProps = {
  invoice: Invoice
  form: CreditLinesForm
  isCreditContextLoading: boolean
  /** The first field that needs input is the reason when nothing above it is empty. */
  autoFocusReason: boolean
  /** The total discount is calculated by an endpoint of the write roles, so a request has none. */
  withTotalDiscount?: boolean
}

/** The correction type and what it needs: quantities or amounts per position. */
function CorrectionFields({
  invoice,
  form,
  isCreditContextLoading,
  withTotalDiscount,
}: Omit<CreditLinesFieldsProps, 'autoFocusReason'>) {
  const { mode, amount, guard } = form
  const marginScheme = invoice.tax_mode === 'MARGIN_SCHEME'
  return (
    <>
      <CorrectionTypeField mode={mode} onChange={form.setMode} marginScheme={marginScheme} />

      {mode === 'PARTIAL' ? (
        <CreateCreditNotePartialLinesTable
          isCreditContextLoading={isCreditContextLoading}
          partialLines={form.partialLines}
          partialLineErrors={form.partialLineErrors}
          onPartialLinesChange={form.setPartialLines}
        />
      ) : null}
      {mode === 'AMOUNT' ? (
        <>
          {/* The server spreads no total discount on a margin-scheme invoice. */}
          {withTotalDiscount && !marginScheme ? <CreateCreditNoteDiscountField total={amount.total} /> : null}
          <CreateCreditNoteAmountLinesTable
            isCreditContextLoading={isCreditContextLoading}
            lines={amount.lines}
            gross={marginScheme}
            errors={amount.errors}
            onLineChange={amount.editLine}
          />
        </>
      ) : null}
      <QuantityError blocker={guard.quantityError} errorRef={guard.quantityErrorRef} />
    </>
  )
}

/** Reason, cause, correction type and the positions or amounts to credit. */
export function CreditLinesFields({ autoFocusReason, ...props }: CreditLinesFieldsProps) {
  const { form } = props
  const { guard } = form
  return (
    <>
      <div className="space-y-2">
        <ReasonField inputRef={guard.reasonRef} value={form.reason} invalid={guard.reasonInvalid} dateFilled={autoFocusReason} onChange={form.setReason} />
      </div>
      {form.asksCause ? <CreditCauseField cause={form.cause} onChange={form.setCause} /> : null}
      {form.isBillingError ? null : <CorrectionFields {...props} />}
    </>
  )
}
