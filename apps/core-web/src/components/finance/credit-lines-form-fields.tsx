import * as React from 'react'
import { useTranslation } from 'react-i18next'
import type { Invoice } from '@/api/types'
import { CreditBalanceHint } from '@/components/finance/credit-note-balance-hint'
import { CreateCreditNoteAmountLinesTable } from '@/components/finance/create-credit-note-amount-lines-table'
import { CreateCreditNotePartialLinesTable } from '@/components/finance/create-credit-note-partial-lines-table'
import type { CreditLinesForm, DialogMode, PartialLineState, SubmitBlocker } from '@/components/finance/use-credit-lines-form'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { sumGross, sumPartialPreview } from '@/lib/credit-note-amounts'
import type { CreditQuantityValidation } from '@/lib/credit-note-quantity'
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
  locked,
}: {
  mode: DialogMode
  onChange: (mode: DialogMode) => void
  locked: boolean
}) {
  const { t } = useTranslation('finance')
  return (
    <div className="space-y-2">
      <Label>{t('creditNotes.createDialog.correctionType')}</Label>
      <Select value={mode} onValueChange={(value: DialogMode) => onChange(value)} disabled={locked}>
        <SelectTrigger>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="FULL">{t('creditNotes.createDialog.modeFull')}</SelectItem>
          <SelectItem value="PARTIAL">{t('creditNotes.createDialog.modePartial')}</SelectItem>
          <SelectItem value="AMOUNT">{t('creditNotes.createDialog.modeAmount')}</SelectItem>
        </SelectContent>
      </Select>
      {locked && <p className="text-xs text-muted-foreground">{t('creditNotes.createDialog.marginSchemeHint')}</p>}
    </div>
  )
}

/** Expected gross credit shown before the draft is created; hidden until the credit context is loaded. */
function CreditPreview({
  invoice,
  mode,
  remainingLines,
  partialLines,
  partialLineErrors,
  amountGross,
}: {
  invoice: Invoice
  mode: DialogMode
  remainingLines: Array<{ remainingGross: string }> | undefined
  partialLines: PartialLineState[]
  partialLineErrors: Map<string, CreditQuantityValidation>
  amountGross: number
}) {
  const { t } = useTranslation('finance')
  if (!remainingLines) return null
  const gross =
    mode === 'FULL'
      ? sumGross(remainingLines)
      : mode === 'AMOUNT'
        ? amountGross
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
  remainingLines: Array<{ remainingGross: string }> | undefined
  isCreditContextLoading: boolean
  /** The first field that needs input is the reason when nothing above it is empty. */
  autoFocusReason: boolean
}

/** Reason, correction type, positions or amounts and the expected gross credit. */
export function CreditLinesFields({
  invoice,
  form,
  remainingLines,
  isCreditContextLoading,
  autoFocusReason,
}: CreditLinesFieldsProps) {
  const { mode, amount, guard } = form
  return (
    <>
      <div className="space-y-2">
        <ReasonField inputRef={guard.reasonRef} value={form.reason} invalid={guard.reasonInvalid} dateFilled={autoFocusReason} onChange={form.setReason} />
      </div>

      <CorrectionTypeField mode={mode} onChange={form.setMode} locked={invoice.tax_mode === 'MARGIN_SCHEME'} />

      {mode === 'PARTIAL' ? (
        <CreateCreditNotePartialLinesTable
          isCreditContextLoading={isCreditContextLoading}
          partialLines={form.partialLines}
          partialLineErrors={form.partialLineErrors}
          onPartialLinesChange={form.setPartialLines}
        />
      ) : null}
      {mode === 'AMOUNT' ? (
        <CreateCreditNoteAmountLinesTable
          isCreditContextLoading={isCreditContextLoading}
          lines={amount.lines}
          unit={amount.unit}
          errors={amount.errors}
          onUnitChange={amount.changeUnit}
          onLinesChange={amount.setLines}
        />
      ) : null}
      <QuantityError blocker={guard.quantityError} errorRef={guard.quantityErrorRef} />
      <CreditPreview
        invoice={invoice}
        mode={mode}
        remainingLines={remainingLines}
        partialLines={form.partialLines}
        partialLineErrors={form.partialLineErrors}
        amountGross={amount.previewGross}
      />
    </>
  )
}
