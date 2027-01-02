import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useBadDebtPreview, useRecordBadDebt, type BadDebtPreview, type BadDebtReason } from '@/api/useBadDebts'
import { AmountField, CashDialog, SelectField } from '@/components/finance/cash-book/cash-dialog'
import { DateField } from '@/components/ui/date-field'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { PURCHASE_DOCUMENT_ACCEPT } from '@/features/purchase-bills/document-file'
import { todayInputValue } from '@/lib/date-utils'
import { getErrorMessage } from '@/lib/error-utils'
import { generateId } from '@/lib/id'
import { formatCurrency } from '@/lib/format'
import { parseTransferAmount, transferAmountPrefill } from '../transfer-payment-form'
import { BadDebtPreviewPanel } from './BadDebtPreviewPanel'
import { BAD_DEBT_REASONS, badDebtBlocker, previewAmount, type BadDebtValues } from './bad-debt-form'

type Props = { invoiceId: string; onClose: () => void }

type Update = (patch: Partial<BadDebtValues>) => void

/** The form values and the two previews: what can be written off at all, and the split of the typed amount. */
function useBadDebtForm(invoiceId: string) {
  const [typed, setValues] = useState<Omit<BadDebtValues, 'amount' | 'fee'> & { amount: string | null; fee: string | null }>({
    reason: '',
    date: '',
    amount: null,
    fee: null,
    file: null,
  })
  const base = useBadDebtPreview(invoiceId)
  const maxAmount = base.data ? Number(base.data.maxAmount) : undefined
  const feeMaximum = base.data ? Number(base.data.feeMaximum) : undefined
  const values: BadDebtValues = {
    ...typed,
    amount: typed.amount ?? transferAmountPrefill(maxAmount),
    fee: typed.fee ?? transferAmountPrefill(feeMaximum || undefined),
  }
  const asked = previewAmount(values.amount, maxAmount)
  const split = useBadDebtPreview(invoiceId, asked, Boolean(asked))
  const update: Update = (patch) => setValues((current) => ({ ...current, ...patch }))
  return { values, update, base, split, asked, maxAmount, feeMaximum }
}

type Form = ReturnType<typeof useBadDebtForm>

function useReason({ values, base, split, maxAmount, feeMaximum }: Form) {
  const { t } = useTranslation('finance')
  const limits = { today: todayInputValue(), invoiceDate: base.data?.invoiceDate, maxAmount, feeMaximum }
  const blocker = badDebtBlocker(values, limits) ?? (split.data?.tax ? null : 'preview')
  return blocker ? t(`badDebt.disabled.${blocker}`) : null
}

function useSubmit(invoiceId: string, { values, update }: Form, onClose: () => void) {
  const { t } = useTranslation('finance')
  const [requestId] = useState(generateId)
  const record = useRecordBadDebt(invoiceId)
  const submit = () => {
    const amount = parseTransferAmount(values.amount)
    if (!values.reason || !values.file || !amount) return
    const input = { requestId, reason: values.reason, uncollectibleOn: values.date, amount, file: values.file }
    // Keep what is sent: a retry after a lost reply must not pick up a new prefill.
    update({ amount: values.amount, fee: values.fee })
    record.mutate(
      { ...input, feeAmount: parseTransferAmount(values.fee) ?? undefined },
      {
        onSuccess: () => {
          toast.success(t('badDebt.recorded'))
          onClose()
        },
      },
    )
  }
  const error = record.error ? getErrorMessage(record.error, t('badDebt.failed')) : null
  // A failed send is repeated as it was: the limits read since may already count it.
  const sent = record.isError ? record.variables : undefined
  const isResend = Boolean(
    sent &&
      sent.reason === values.reason &&
      sent.uncollectibleOn === values.date &&
      sent.amount === parseTransferAmount(values.amount) &&
      sent.feeAmount === (parseTransferAmount(values.fee) ?? undefined) &&
      sent.file === values.file,
  )
  return { submit, error, isResend, pending: record.isPending }
}

function DateAndReason({ values, update, preview }: { values: BadDebtValues; update: Update; preview: BadDebtPreview | undefined }) {
  const { t } = useTranslation('finance')
  const dateId = useId()
  const isClosed = Boolean(values.date && preview?.closedThrough && values.date <= preview.closedThrough)
  return (
    <>
      <SelectField
        label={t('badDebt.reason')}
        value={values.reason}
        options={[
          { value: '', label: t('badDebt.chooseReason') },
          ...BAD_DEBT_REASONS.map((value) => ({ value, label: t(`badDebt.reasons.${value}`) })),
        ]}
        onChange={(reason) => update({ reason: reason as BadDebtReason | '' })}
      />
      <div className="space-y-1">
        <Label htmlFor={dateId} className={REQUIRED_LABEL_CLASS}>{t('badDebt.date')}</Label>
        <DateField
          id={dateId}
          aria-required
          value={values.date}
          onChange={(date) => update({ date })}
          minDate={preview?.invoiceDate}
          maxDate={todayInputValue()}
        />
        {isClosed ? <p role="status" className="text-sm font-medium text-warning">{t('badDebt.closedMonth')}</p> : null}
      </div>
    </>
  )
}

function EvidenceField({ update }: { update: Update }) {
  const { t } = useTranslation('finance')
  const id = useId()
  return (
    <div className="space-y-1">
      <Label htmlFor={id} className={REQUIRED_LABEL_CLASS}>{t('badDebt.evidence')}</Label>
      <Input
        id={id}
        type="file"
        aria-required
        accept={PURCHASE_DOCUMENT_ACCEPT}
        className="min-h-11"
        onChange={(event) => update({ file: event.target.files?.[0] ?? null })}
      />
    </div>
  )
}

/** "Ausbuchen": an uncollectable receivable with its proof and the VAT correction (AUT-4237). Mounted per opening. */
export function BadDebtDialog({ invoiceId, onClose }: Props) {
  const { t } = useTranslation('finance')
  const form = useBadDebtForm(invoiceId)
  const { values, update, base, split, asked, feeMaximum } = form
  const reason = useReason(form)
  const { submit, error, isResend, pending } = useSubmit(invoiceId, form, onClose)
  const country = base.data?.country
  return (
    <CashDialog
      title={t('badDebt.title')}
      hint={country ? { label: t('badDebt.hintLabel'), text: t(`badDebt.hint.${country}`) } : undefined}
      submitLabel={t('badDebt.submit')}
      reason={isResend ? null : reason}
      pending={pending}
      error={error}
      onSubmit={submit}
      onClose={onClose}
    >
      <DateAndReason values={values} update={update} preview={base.data} />
      <AmountField label={t('badDebt.amount')} value={values.amount} onChange={(amount) => update({ amount })} />
      {feeMaximum || values.fee ? (
        <>
          <AmountField label={t('badDebt.fee')} value={values.fee} onChange={(fee) => update({ fee })} required={false} />
          <p className="text-xs text-muted-foreground">{t('badDebt.feeMaximum', { amount: formatCurrency(feeMaximum ?? 0) })}</p>
        </>
      ) : null}
      {base.data?.marginScheme ? <p className="text-xs text-muted-foreground">{t('badDebt.marginScheme')}</p> : null}
      <BadDebtPreviewPanel base={base} split={split} asked={Boolean(asked)} />
      <EvidenceField update={update} />
    </CashDialog>
  )
}
