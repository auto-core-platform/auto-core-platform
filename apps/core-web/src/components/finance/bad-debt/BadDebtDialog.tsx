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
import { parseTransferAmount, transferAmountPrefill } from '../transfer-payment-form'
import { BadDebtPreviewPanel } from './BadDebtPreviewPanel'
import { BAD_DEBT_REASONS, badDebtBlocker, previewAmount, type BadDebtValues } from './bad-debt-form'

type Props = { invoiceId: string; onClose: () => void }

type Update = (patch: Partial<BadDebtValues>) => void

/** The form values and the two previews: what can be written off at all, and the split of the typed amount. */
function useBadDebtForm(invoiceId: string) {
  const [typed, setValues] = useState<Omit<BadDebtValues, 'amount'> & { amount: string | null }>({
    reason: '',
    date: '',
    amount: null,
    fee: '',
    file: null,
  })
  const base = useBadDebtPreview(invoiceId)
  const maxAmount = base.data ? Number(base.data.maxAmount) : undefined
  const values: BadDebtValues = { ...typed, amount: typed.amount ?? transferAmountPrefill(maxAmount) }
  const asked = previewAmount(values.amount, maxAmount)
  const split = useBadDebtPreview(invoiceId, asked, Boolean(asked))
  const update: Update = (patch) => setValues((current) => ({ ...current, ...patch }))
  return { values, update, base, split, asked, maxAmount }
}

type Form = ReturnType<typeof useBadDebtForm>

function useReason({ values, base, split, maxAmount }: Form) {
  const { t } = useTranslation('finance')
  const limits = { today: todayInputValue(), invoiceDate: base.data?.invoiceDate, maxAmount }
  const blocker = badDebtBlocker(values, limits) ?? (split.data?.tax ? null : 'preview')
  return blocker ? t(`badDebt.disabled.${blocker}`) : null
}

function useSubmit(invoiceId: string, { values }: Form, onClose: () => void) {
  const { t } = useTranslation('finance')
  const [requestId] = useState(generateId)
  const record = useRecordBadDebt(invoiceId)
  const submit = () => {
    const amount = parseTransferAmount(values.amount)
    if (!values.reason || !values.file || !amount) return
    const input = { requestId, reason: values.reason, uncollectibleOn: values.date, amount, file: values.file }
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
  return { submit, error, pending: record.isPending }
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
  const { values, update, base, split, asked } = form
  const reason = useReason(form)
  const { submit, error, pending } = useSubmit(invoiceId, form, onClose)
  const country = base.data?.country
  return (
    <CashDialog
      title={t('badDebt.title')}
      hint={country ? { label: t('badDebt.hintLabel'), text: t(`badDebt.hint.${country}`) } : undefined}
      submitLabel={t('badDebt.submit')}
      reason={reason}
      pending={pending}
      error={error}
      onSubmit={submit}
      onClose={onClose}
    >
      <DateAndReason values={values} update={update} preview={base.data} />
      <AmountField label={t('badDebt.amount')} value={values.amount} onChange={(amount) => update({ amount })} />
      <AmountField label={t('badDebt.fee')} value={values.fee} onChange={(fee) => update({ fee })} required={false} />
      {base.data?.marginScheme ? <p className="text-xs text-muted-foreground">{t('badDebt.marginScheme')}</p> : null}
      <BadDebtPreviewPanel base={base} split={split} asked={Boolean(asked)} />
      <EvidenceField update={update} />
    </CashDialog>
  )
}
