import { useId } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { can, type Access } from '@/access/access'
import {
  useCancelFiscalReceipt,
  useInvoiceSettlement,
  type FiscalisationBlocker,
  useReconcileSettlement,
} from '@/api/useInvoiceSettlement'
import type { ComponentProps } from 'react'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { createInvoiceSettlementActions } from '@/features/actions/invoice-settlement-actions'
import { usePublishCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import { openBankAmountHref, useCanOpenBank } from '@/lib/bank-transaction-links'
import { getFieldIssueMessage } from '@/api/api-error'
import { DateField } from '@/components/ui/date-field'
import { FieldError, fieldInvalidProps } from '@/components/ui/field-error'
import { todayInputValue } from '@/lib/date-utils'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { cn } from '@/lib/utils'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { FinanceLocaleGate } from '@/components/finance/FinanceLocaleGate'
import { PaymentDeliveryNotice } from './PaymentDeliveryNotice'
import { isSettleableStatus, settlementState, settlementVisibility } from './invoice-settlement-state'
import { RegisterPaymentButton } from './register-payment/RegisterPaymentButton'
import { useRegisterInvoice } from './register-payment/use-register-invoice'
import { useRecordSettlementForm } from './useRecordSettlementForm'
import { useSettlementToasts } from './useSettlementToasts'
import { PaymentWarningDialog } from './PaymentWarningDialog'

type Props = {
  invoiceId: string
  invoiceStatus: string
  access: Access
  /** The site of the invoice; needed for the German register. */
  siteId?: string | null
}

function AmountField({ form }: { form: ReturnType<typeof useRecordSettlementForm> }) {
  const { t } = useTranslation('finance')
  const id = useId()

  return (
    <div className="space-y-1">
      <Label htmlFor={id} className={cn(REQUIRED_LABEL_CLASS, 'text-xs')}>{t('settlement.transfer.amount')}</Label>
      <Input
        id={id}
        className="h-9 w-32 max-sm:h-11 max-sm:w-full"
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

export function ExternalReceiptFields({
  form,
}: {
  form: Pick<ReturnType<typeof useRecordSettlementForm>, 'receipt' | 'submit'>
}) {
  const { t } = useTranslation('finance')
  const { receipt } = form
  const { number: numberId, date: dateId } = receipt.ids
  const numberError = receipt.numberIssue ? getFieldIssueMessage(receipt.numberIssue) : null
  const dateError = receipt.dateIssue ? getFieldIssueMessage(receipt.dateIssue) : null

  return (
    <>
      <div className="space-y-1">
        <Label htmlFor={numberId} className={cn(REQUIRED_LABEL_CLASS, 'text-xs')}>{t('settlement.externalReceiptNo')}</Label>
        <Input
          id={numberId}
          className="h-9 w-36 max-sm:h-11 max-sm:w-full"
          maxLength={40}
          aria-required
          {...fieldInvalidProps(`${numberId}-error`, numberError)}
          value={receipt.number}
          onChange={(event) => receipt.setNumber(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') form.submit()
          }}
        />
        <div className="w-36 max-sm:w-full">
          <FieldError id={`${numberId}-error`} message={numberError} />
        </div>
      </div>
      <div className="space-y-1">
        <Label htmlFor={dateId} className={cn(REQUIRED_LABEL_CLASS, 'text-xs')}>{t('settlement.receiptDate')}</Label>
        <div className="w-44 space-y-1 max-sm:w-full">
          <DateField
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
  size?: ComponentProps<typeof RegistryActionButton>['size']
}

function SettlementActionButton({
  invoiceId, access, action, run, pending, paletteEnabled = true, variant, size, disabledReason,
}: SettlementActionProps) {
  const reasonId = useId()
  const record = { id: invoiceId }
  const runContext = { run }
  usePublishCurrentRecordActions(
    'invoice', record, !pending && paletteEnabled ? [action] : [], runContext, access, '',
  )
  return (
    <div className="flex flex-col items-end gap-1 max-sm:items-stretch">
      <RegistryActionButton
        action={action}
        record={record}
        runContext={runContext}
        access={access}
        variant={variant}
        size={size}
        disabled={pending || Boolean(disabledReason)}
        aria-busy={pending}
        aria-describedby={disabledReasonDescribedBy(reasonId, disabledReason)}
        className="max-sm:min-h-11"
      />
      <DisabledReason id={reasonId} reason={disabledReason} />
    </div>
  )
}

function RecordControls({
  invoiceId, access, form,
}: Pick<SettlementActionProps, 'invoiceId' | 'access'> & { form: ReturnType<typeof useRecordSettlementForm> }) {
  const { t } = useTranslation('finance')

  return (
    <>
      <Select value={form.method} onValueChange={(value) => form.setMethod(value as 'CASH' | 'CARD')}>
        <SelectTrigger className="h-9 w-[120px] max-sm:min-h-11 max-sm:w-full" aria-label={t('settlement.methodLabel')}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="CASH">{t('settlement.methodCash')}</SelectItem>
          <SelectItem value="CARD">{t('settlement.methodCard')}</SelectItem>
        </SelectContent>
      </Select>
      <SettlementActionButton
        invoiceId={invoiceId}
        access={access}
        action={createInvoiceSettlementActions(t).record}
        run={form.submit}
        pending={form.isPending}
        paletteEnabled={form.canSubmit}
        variant="default"
        disabledReason={form.amountBlocker ? t(`settlement.transfer.disabled.${form.amountBlocker}`) : null}
      />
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
      size="sm"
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
      size="sm"
      pending={cancel.isPending}
      run={() => cancel.mutate(receiptId, { onSuccess: toasts.onCancelSuccess, onError: toasts.onError })}
    />
  )
}

const BANK_LINK_CLASS =
  'inline-flex min-h-11 items-center justify-end font-medium text-primary underline-offset-4 hover:underline max-sm:justify-start'

function BankReconciliationLink({ label, outstanding }: { label: string; outstanding: string | undefined }) {
  const { i18n } = useTranslation()
  return (
    <Link to={openBankAmountHref(outstanding, i18n.language)} className={BANK_LINK_CLASS}>
      {label}
    </Link>
  )
}

function SettlementFiscalOffNotice({ canOpenBank, outstanding }: { canOpenBank: boolean; outstanding: string | undefined }) {
  const { t } = useTranslation('finance')
  const label = t('settlement.fiscalOff')
  return (
    <div className="flex max-w-sm flex-col items-end gap-1 text-right text-xs text-muted-foreground max-sm:max-w-none max-sm:items-stretch max-sm:text-left">
      {canOpenBank ? <BankReconciliationLink label={label} outstanding={outstanding} /> : <p>{label}</p>}
    </div>
  )
}

function SettlementAdminOnlyNotice() {
  const { t } = useTranslation('finance')
  return (
    <p className="max-w-sm text-right text-xs text-muted-foreground max-sm:max-w-none max-sm:text-left">
      {t('settlement.adminOnly')}
    </p>
  )
}

function SettlementBlockedNotice({ blocker }: { blocker: FiscalisationBlocker }) {
  const { t } = useTranslation('finance')
  return (
    <p className="max-w-sm text-right text-sm text-muted-foreground max-sm:max-w-none max-sm:text-left">
      {t(`settlement.blocked.${blocker}`)}
    </p>
  )
}

type SettlementUiState = ReturnType<typeof settlementState>

type InvoiceSettlementActionsBodyProps = {
  invoiceId: string
  access: Access
  needsExternalReceipt: boolean
  form: ReturnType<typeof useRecordSettlementForm>
  payment: Parameters<typeof settlementState>[1]
} & SettlementUiState

function InvoiceSettlementActionsBody({
  invoiceId,
  access,
  needsExternalReceipt,
  form,
  payment,
  hasOpenReceipt,
  signedNormal,
  showRecord,
  showReconcile,
  showCancel,
}: InvoiceSettlementActionsBodyProps) {
  return (
    <div className="flex flex-col items-end gap-2 max-sm:items-stretch">
      {showRecord ? (
        <div className="flex flex-wrap items-start justify-end gap-2 max-sm:flex-col max-sm:items-stretch">
          <AmountField form={form} />
          {needsExternalReceipt ? <ExternalReceiptFields form={form} /> : null}
        </div>
      ) : null}
      <div className="flex flex-wrap items-start justify-end gap-2 max-sm:flex-col max-sm:items-stretch">
        {showRecord ? (
          <RecordControls
            invoiceId={invoiceId}
            access={access}
            form={form}
          />
        ) : null}
        {showReconcile ? (
          <ReconcileButton
            invoiceId={invoiceId}
            access={access}
            idempotencyKey={hasOpenReceipt ? payment?.idempotencyKey : undefined}
          />
        ) : null}
        {showCancel && signedNormal ? <CancelReceiptButton invoiceId={invoiceId} access={access} receiptId={signedNormal.id} /> : null}
      </div>
      <PaymentDeliveryNotice key={invoiceId} phase={form.phase} onCancel={form.cancelQueued} />
    </div>
  )
}

/** AUT-4344: where ACP's own register cannot take the invoice, say so instead of showing the form. */
function FiscalisationGate(props: InvoiceSettlementActionsBodyProps) {
  const blocker = useInvoiceSettlement(props.invoiceId).data?.fiscalisationBlocker
  const blocked = props.showRecord ? blocker : null
  return (
    <div className="flex flex-col items-end gap-2 max-sm:items-stretch">
      {blocked ? <SettlementBlockedNotice blocker={blocked} /> : null}
      <PaymentWarningDialog {...props.form.warningDialog} />
      <InvoiceSettlementActionsBody {...props} showRecord={props.showRecord && !blocked} />
    </div>
  )
}

/** AUT-4489: a cash register has its own "Kassieren" dialog. */
function takesAtRegister({
  siteId,
  rksvMode,
  access,
  invoiceStatus,
  outstanding,
}: {
  siteId: string | null | undefined
  rksvMode: string | undefined
  access: Access
  invoiceStatus: string
  outstanding: string | undefined
}) {
  return (
    Boolean(siteId) &&
    rksvMode === 'REQUIRED_ACP_TSE' &&
    can(access, 'cash_register.payment.take') &&
    isSettleableStatus(invoiceStatus) &&
    Number(outstanding) > 0
  )
}

export function InvoiceSettlementActions(props: Props) {
  return (
    <FinanceLocaleGate>
      <InvoiceSettlementActionsLoaded {...props} />
    </FinanceLocaleGate>
  )
}

/** The register button stays mounted: its dialog must outlive the open balance it settles. */
function InvoiceSettlementActionsLoaded(props: Props) {
  const { invoiceId, invoiceStatus, access, siteId } = props
  const { t } = useTranslation('finance')
  const { data } = useInvoiceSettlement(invoiceId)
  const { rksvMode, outstanding } = useRegisterInvoice(siteId, invoiceId, access, data)
  const canOpenBank = useCanOpenBank(access)
  const atRegister = takesAtRegister({ siteId, rksvMode, access, invoiceStatus, outstanding })

  return (
    <>
      {siteId ? (
        <RegisterPaymentButton siteId={siteId} invoiceId={invoiceId} access={access} visible={atRegister}>
          {canOpenBank ? <BankReconciliationLink label={t('settlement.fiscalOffNext')} outstanding={outstanding} /> : null}
        </RegisterPaymentButton>
      ) : null}
      {atRegister ? null : <ManualSettlement {...{ invoiceId, invoiceStatus, access, data, rksvMode, outstanding, canOpenBank }} />}
    </>
  )
}

function ManualSettlement({
  invoiceId,
  invoiceStatus,
  access,
  data,
  rksvMode,
  outstanding,
  canOpenBank,
}: Pick<Props, 'invoiceId' | 'invoiceStatus' | 'access'> & {
  data: ReturnType<typeof useInvoiceSettlement>['data']
  rksvMode: string | undefined
  outstanding: string | undefined
  canOpenBank: boolean
}) {
  const { t } = useTranslation('finance')
  const payment = data?.payment
  const needsExternalReceipt = rksvMode === 'REQUIRED_EXTERNAL_KASSE'
  const form = useRecordSettlementForm(invoiceId, needsExternalReceipt, outstanding)
  const { hasOpenReceipt, signedNormal, showRecord, showReconcile, showCancel } = settlementState(
    invoiceStatus,
    payment,
    outstanding,
  )
  const visibility = settlementVisibility({
    canManage: can(access, 'invoice.settlement.record'),
    rksvMode,
    invoiceStatus,
    canIssue: can(access, 'invoice.issue'),
    outstanding,
    canOpenBank,
  })
  if (visibility === 'hidden') return null
  if (visibility === 'adminOnly') return <SettlementAdminOnlyNotice />
  if (visibility === 'bankLink') {
    return (
      <div className="flex flex-col items-end max-sm:items-stretch">
        <BankReconciliationLink label={t('settlement.fiscalOffNext')} outstanding={outstanding} />
      </div>
    )
  }
  if (visibility === 'fiscalOff') {
    return <SettlementFiscalOffNotice canOpenBank={canOpenBank} outstanding={outstanding} />
  }

  return (
    <FiscalisationGate
      invoiceId={invoiceId}
      access={access}
      needsExternalReceipt={needsExternalReceipt}
      form={form}
      payment={payment}
      hasOpenReceipt={hasOpenReceipt}
      signedNormal={signedNormal}
      showRecord={showRecord}
      showReconcile={showReconcile}
      showCancel={showCancel}
    />
  )
}
