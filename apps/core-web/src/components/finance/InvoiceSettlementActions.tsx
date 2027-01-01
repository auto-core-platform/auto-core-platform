import { useContext, useId, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { Access } from '@/access/access'
import {
  useCancelFiscalReceipt,
  useReconcileSettlement,
} from '@/api/useInvoiceSettlement'
import type { ComponentProps } from 'react'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { createInvoiceSettlementActions } from '@/features/actions/invoice-settlement-actions'
import { usePublishCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import { getFieldIssueMessage } from '@/api/api-error'
import { useBookingLock } from '@/api/usePostingLock'
import { BookingDateField } from '@/features/posting-date/BookingDateField'
import { FieldError, fieldInvalidProps } from '@/components/ui/field-error'
import { todayInputValue } from '@/lib/date-utils'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { CardPlaceContext, cn } from '@/lib/utils'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { SIDE_ACTION } from '@/components/document/SideCardHeader'
import { InfoHint } from '@/components/ui/info-hint'
import { PaymentDeliveryNotice } from './PaymentDeliveryNotice'
import { paymentBlocker, type InvoicePayments } from './use-invoice-payments'
import { useRecordSettlementForm } from './useRecordSettlementForm'
import { useSettlementToasts } from './useSettlementToasts'
import { PaymentWarningDialog } from './PaymentWarningDialog'

function AmountField({ form }: { form: ReturnType<typeof useRecordSettlementForm> }) {
  const { t } = useTranslation('finance')
  const id = useId()

  return (
    <div className="space-y-1">
      <Label htmlFor={id} className={cn(REQUIRED_LABEL_CLASS, 'text-xs')}>{t('settlement.transfer.amount')}</Label>
      <Input
        id={id}
        className="h-9 max-sm:h-11"
        inputMode="decimal"
        aria-required
        value={form.amount}
        onChange={(event) => form.setAmount(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') form.submit()
        }}
      />
    </div>
  )
}

/** Two fields side by side; in a side panel each one takes its own line where both do not fit. */
export function ExternalReceiptFields({
  form,
  hint,
  invoiceId,
}: {
  form: Pick<ReturnType<typeof useRecordSettlementForm>, 'receipt' | 'submit'>
  /** Without one the invoice is issued now, at the active site. */
  invoiceId?: string
  /** Behind the label of the receipt number. */
  hint?: ReactNode
}) {
  const { t } = useTranslation('finance')
  const isSide = useContext(CardPlaceContext) === 'side'
  const { receipt } = form
  const lock = useBookingLock({ invoiceId })
  const { number: numberId, date: dateId } = receipt.ids
  const numberError = receipt.numberIssue ? getFieldIssueMessage(receipt.numberIssue) : null
  const dateError = receipt.dateIssue ? getFieldIssueMessage(receipt.dateIssue) : null

  return (
    <>
      <div className={cn('space-y-1', isSide && 'min-w-0 flex-1 basis-30')}>
        <div className={cn('flex items-center gap-1', isSide && 'h-5')}>
          <Label htmlFor={numberId} className={cn(REQUIRED_LABEL_CLASS, 'text-xs')}>{t('settlement.externalReceiptNo')}</Label>
          {hint}
        </div>
        <Input
          id={numberId}
          className={cn('h-9 max-sm:h-11', !isSide && 'w-36 max-sm:w-full')}
          maxLength={40}
          aria-required
          {...fieldInvalidProps(`${numberId}-error`, numberError)}
          value={receipt.number}
          onChange={(event) => receipt.setNumber(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') form.submit()
          }}
        />
        <div className={cn(!isSide && 'w-36 max-sm:w-full')}>
          <FieldError id={`${numberId}-error`} message={numberError} />
        </div>
      </div>
      <div className={cn('space-y-1', isSide && 'min-w-0 flex-1 basis-42')}>
        <div className={cn('flex items-center', isSide && 'h-5')}>
          <Label htmlFor={dateId} className={cn(REQUIRED_LABEL_CLASS, 'text-xs')}>{t('settlement.receiptDate')}</Label>
        </div>
        <div className={cn('space-y-1', !isSide && 'w-44 max-sm:w-full')}>
          <BookingDateField
            lock={lock}
            id={dateId}
            className="h-9"
            value={receipt.date}
            onChange={receipt.setDate}
            maxDate={todayInputValue()}
            {...fieldInvalidProps(`${dateId}-error`, dateError)}
          />
          <FieldError id={`${dateId}-error`} message={dateError} />
        </div>
      </div>
    </>
  )
}

type SettlementActionProps = {
  invoiceId: string
  access: Access
  action: ReturnType<typeof createInvoiceSettlementActions>[keyof ReturnType<typeof createInvoiceSettlementActions>]
  run: (method?: 'CASH' | 'CARD') => void
  pending: boolean
  paletteEnabled?: boolean
  variant?: ComponentProps<typeof RegistryActionButton>['variant']
  /** Visible reason that keeps the button disabled; null or unset when it may run. */
  disabledReason?: string | null
}

function SettlementActionButton({
  invoiceId, access, action, run, pending, paletteEnabled = true, variant = 'outline', disabledReason,
}: SettlementActionProps) {
  const reasonId = useId()
  const record = { id: invoiceId }
  const runContext = { run }
  usePublishCurrentRecordActions(
    'invoice', record, !pending && paletteEnabled ? [action] : [], runContext, access, '',
  )
  return (
    <div className="flex flex-col items-start gap-1">
      <RegistryActionButton
        action={action}
        record={record}
        runContext={runContext}
        access={access}
        variant={variant}
        size="sm"
        disabled={pending || Boolean(disabledReason)}
        aria-busy={pending}
        aria-describedby={disabledReasonDescribedBy(reasonId, disabledReason)}
        className={SIDE_ACTION}
      />
      <DisabledReason id={reasonId} reason={disabledReason} />
    </div>
  )
}

function MethodField({ form }: { form: ReturnType<typeof useRecordSettlementForm> }) {
  const { t } = useTranslation('finance')
  const id = useId()
  return (
    <div className="space-y-1">
      <Label htmlFor={id} className="text-xs">{t('settlement.methodLabel')}</Label>
      <Select value={form.method} onValueChange={(value) => form.setMethod(value as 'CASH' | 'CARD')}>
        <SelectTrigger id={id} className="h-9 max-sm:min-h-11">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="CASH">{t('settlement.methodCash')}</SelectItem>
          <SelectItem value="CARD">{t('settlement.methodCard')}</SelectItem>
        </SelectContent>
      </Select>
    </div>
  )
}

function RecordFields({ form, needsExternalReceipt, invoiceId }: { form: ReturnType<typeof useRecordSettlementForm>; needsExternalReceipt: boolean; invoiceId: string }) {
  const { t } = useTranslation('finance')
  return (
    <>
      <div className="grid grid-cols-2 items-start gap-2">
        <AmountField form={form} />
        <MethodField form={form} />
      </div>
      {needsExternalReceipt ? (
        <div className="flex flex-wrap items-start gap-2">
          <ExternalReceiptFields
            form={form}
            invoiceId={invoiceId}
            hint={<InfoHint label={t('settlement.externalReversal.hintLabel')}>{t('settlement.externalKasseHint')}</InfoHint>}
          />
        </div>
      ) : null}
    </>
  )
}

function ReconcileButton({
  invoiceId, access, idempotencyKey,
}: Pick<SettlementActionProps, 'invoiceId' | 'access'> & { idempotencyKey: string | undefined }) {
  const { t } = useTranslation('finance')
  const toasts = useSettlementToasts()
  const reconcile = useReconcileSettlement(invoiceId, idempotencyKey)

  return (
    <SettlementActionButton
      invoiceId={invoiceId}
      access={access}
      action={createInvoiceSettlementActions(t).reconcile}
      pending={reconcile.isPending}
      run={() => reconcile.mutate(undefined, { onSuccess: toasts.onReconcileSuccess, onError: toasts.onError })}
    />
  )
}

function CancelReceiptButton({
  invoiceId, access, receiptId,
}: Pick<SettlementActionProps, 'invoiceId' | 'access'> & { receiptId: string }) {
  const { t } = useTranslation('finance')
  const toasts = useSettlementToasts()
  const cancel = useCancelFiscalReceipt(invoiceId)

  return (
    <SettlementActionButton
      invoiceId={invoiceId}
      access={access}
      action={createInvoiceSettlementActions(t).cancel}
      pending={cancel.isPending}
      run={() => cancel.mutate(receiptId, { onSuccess: toasts.onCancelSuccess, onError: toasts.onError })}
    />
  )
}

/** Cash and card taken outside the ACP register dialog: the form, and the repair of an open or signed receipt. */
export function InvoiceSettlementActions({ payments, quiet }: { payments: InvoicePayments; quiet: boolean }) {
  const { t } = useTranslation('finance')
  const { invoice, access, state, settlement, register } = payments
  const shared = { invoiceId: invoice.id, access }
  const needsExternalReceipt = register.rksvMode === 'REQUIRED_EXTERNAL_KASSE'
  const form = useRecordSettlementForm(invoice.id, needsExternalReceipt, register.outstanding)
  // AUT-4344: where ACP's own register cannot take the invoice, the page says why instead of showing the form.
  const showRecord = state.showRecord && !paymentBlocker(payments)
  const receiptId = state.showCancel ? state.signedNormal?.id : undefined
  return (
    <>
      {showRecord ? <RecordFields form={form} invoiceId={invoice.id} needsExternalReceipt={needsExternalReceipt} /> : null}
      <div className="flex flex-wrap items-start gap-2 empty:hidden">
        {state.showReconcile ? (
          <ReconcileButton {...shared} idempotencyKey={state.hasOpenReceipt ? settlement?.payment?.idempotencyKey : undefined} />
        ) : null}
        {receiptId ? <CancelReceiptButton {...shared} receiptId={receiptId} /> : null}
        {showRecord ? (
          <SettlementActionButton
            {...shared}
            action={createInvoiceSettlementActions(t).record}
            run={form.submit}
            pending={form.isPending}
            paletteEnabled={form.canSubmit}
            variant={quiet ? 'outline' : 'default'}
            disabledReason={form.amountBlocker ? t(`settlement.transfer.disabled.${form.amountBlocker}`) : null}
          />
        ) : null}
      </div>
      <PaymentDeliveryNotice phase={form.phase} onCancel={form.cancelQueued} />
      <PaymentWarningDialog {...form.warningDialog} />
    </>
  )
}
