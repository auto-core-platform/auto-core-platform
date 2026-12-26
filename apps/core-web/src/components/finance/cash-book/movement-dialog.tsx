import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import {
  useBookCashMovement,
  useRequestExpenseClearance,
  type CashBook,
  type MovementRequest,
} from '@/api/cash-book'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { getErrorCode, getErrorMessage } from '@/lib/error-utils'
import { formatCurrency } from '@/lib/format'
import { generateId } from '@/lib/id'
import { apiAmount, VAT_RATES, type CashBlocker } from './cash-book-form'
import { AmountField, CashDialog, SelectField, TextField } from './cash-dialog'

export type MovementKind = 'transfer' | 'expense' | 'otherIncome' | 'private'

type Props = { siteId: string; book: CashBook; registerId: string; kind: MovementKind; onClose: () => void }

type Values = {
  amount: string
  direction: 'OUT' | 'IN'
  counterparty: 'BANK' | 'SAFE' | 'REGISTER'
  targetRegisterId: string
  text: string
  vatRate: string
  voucher: File | null
  privateKind: 'DEPOSIT' | 'WITHDRAWAL'
}

/** Money that leaves the till; the server refuses more than is in it, the form says so first. */
function leavesTill(kind: MovementKind, values: Values): boolean {
  if (kind === 'transfer') return values.direction === 'OUT'
  if (kind === 'private') return values.privateKind === 'WITHDRAWAL'
  return kind === 'expense'
}

function movementBlocker(kind: MovementKind, values: Values, book: CashBook, till: number): CashBlocker | null {
  const amount = apiAmount(values.amount)
  if (!amount) return 'amount'
  if (leavesTill(kind, values) && Number(amount) > till) return 'tillShort'
  if (kind === 'transfer') {
    if (values.counterparty === 'REGISTER' && !values.targetRegisterId) return 'target'
    if (values.counterparty === 'SAFE' && values.direction === 'IN' && Number(amount) > Number(book.safeBalance)) {
      return 'safeShort'
    }
  }
  if ((kind === 'expense' || kind === 'otherIncome') && !values.text.trim()) return 'text'
  if (kind === 'expense' && !values.voucher) return 'voucher'
  return null
}

function movementRequest(kind: MovementKind, values: Values, idempotencyKey: string, approvalId?: string): MovementRequest {
  const amount = apiAmount(values.amount) ?? ''
  const approval = approvalId ? { approvalId } : {}
  if (kind === 'transfer') {
    const register = values.counterparty === 'REGISTER' ? { targetRegisterId: values.targetRegisterId } : {}
    const { direction, counterparty } = values
    return { kind: 'transfers', body: { idempotencyKey, amount, direction, counterparty, ...register } }
  }
  if (kind === 'private') {
    return { kind: 'private-movements', body: { idempotencyKey, amount, kind: values.privateKind } }
  }
  if (kind === 'expense') {
    const body = { idempotencyKey, amount, purpose: values.text.trim(), vatRate: values.vatRate as '0', ...approval }
    // The blocker keeps the button disabled without a file.
    return { kind: 'expenses', body, voucher: values.voucher! }
  }
  return { kind: 'other-income', body: { idempotencyKey, amount, reason: values.text.trim(), ...approval } }
}

/**
 * Books a movement. An expense or other money above the company's limit needs a second person: the first
 * press records the request, the next one books once it is confirmed (AUT-4575).
 */
function useMovementSubmit({ siteId, book, registerId, kind, onClose }: Props) {
  const { t } = useTranslation('finance')
  const [idempotencyKey] = useState(generateId)
  const movement = useBookCashMovement(siteId, registerId)
  const clearance = useRequestExpenseClearance(siteId, registerId)
  const [approval, setApproval] = useState<{ id: string; amount: string } | null>(null)
  const [error, setError] = useState<string | null>(null)

  const submit = async (values: Values) => {
    const amount = apiAmount(values.amount) ?? ''
    const limited = (kind === 'expense' || kind === 'otherIncome') && Number(amount) > book.smallExpenseLimit
    const known = approval?.amount === amount ? approval.id : undefined
    setError(null)
    try {
      if (limited && !known) {
        const { approvalId } = await clearance.mutateAsync(Number(amount))
        if (approvalId) {
          setApproval({ id: approvalId, amount })
          return
        }
      }
      await movement.mutateAsync(movementRequest(kind, values, idempotencyKey, known))
      toast.success(t('cashBook.booked'))
      onClose()
    } catch (failure) {
      const waiting = getErrorCode(failure) === 'CASH_APPROVAL_REQUIRED'
      setError(waiting ? t('cashBook.movement.stillWaiting') : getErrorMessage(failure, t('cashBook.failed')))
    }
  }

  return {
    submit,
    pending: movement.isPending || clearance.isPending,
    waiting: approval !== null,
    error,
  }
}

function TransferFields({ book, registerId, values, update }: Props & FieldProps) {
  const { t } = useTranslation('finance')
  const others = book.registers.filter((register) => register.id !== registerId)
  const places = (['BANK', 'SAFE', 'REGISTER'] as const).filter(
    (place) => place !== 'REGISTER' || (values.direction === 'OUT' && others.length > 0),
  )
  return (
    <>
      <SelectField
        label={t('cashBook.movement.direction')}
        value={values.direction}
        options={(['OUT', 'IN'] as const).map((value) => ({ value, label: t(`cashBook.movement.directions.${value}`) }))}
        onChange={(direction) =>
          update({
            direction: direction as Values['direction'],
            counterparty: values.counterparty === 'REGISTER' ? 'BANK' : values.counterparty,
          })
        }
      />
      <SelectField
        label={t(`cashBook.movement.place.${values.direction}`)}
        value={values.counterparty}
        options={places.map((value) => ({ value, label: t(`cashBook.places.${value}`) }))}
        onChange={(counterparty) => update({ counterparty: counterparty as Values['counterparty'] })}
      />
      {values.counterparty === 'REGISTER' ? (
        <SelectField
          label={t('cashBook.movement.targetRegister')}
          value={values.targetRegisterId}
          options={[{ value: '', label: '–' }, ...others.map((item) => ({ value: item.id, label: item.name }))]}
          onChange={(targetRegisterId) => update({ targetRegisterId })}
        />
      ) : null}
    </>
  )
}

type FieldProps = { values: Values; update: (patch: Partial<Values>) => void }

function ExpenseFields({ book, values, update }: Props & FieldProps) {
  const { t } = useTranslation('finance')
  const fileId = useId()
  return (
    <>
      <TextField label={t('cashBook.movement.purpose')} value={values.text} onChange={(text) => update({ text })} />
      <SelectField
        label={t('cashBook.movement.vatRate')}
        value={values.vatRate}
        options={(VAT_RATES[book.country] ?? []).map((value) => ({ value, label: `${value} %` }))}
        onChange={(vatRate) => update({ vatRate })}
      />
      <div className="space-y-1">
        <Label htmlFor={fileId} className={REQUIRED_LABEL_CLASS}>
          {t('cashBook.movement.voucher')}
        </Label>
        <Input
          id={fileId}
          type="file"
          aria-required
          accept="application/pdf,image/jpeg,image/png"
          className="min-h-11"
          onChange={(event) => update({ voucher: event.target.files?.[0] ?? null })}
        />
      </div>
    </>
  )
}

function KindFields(props: Props & FieldProps) {
  const { t } = useTranslation('finance')
  const { kind, values, update } = props
  if (kind === 'transfer') return <TransferFields {...props} />
  if (kind === 'expense') return <ExpenseFields {...props} />
  if (kind === 'otherIncome') {
    return <TextField label={t('cashBook.movement.reason')} value={values.text} onChange={(text) => update({ text })} />
  }
  return (
    <SelectField
      label={t('cashBook.movement.privateKind')}
      value={values.privateKind}
      options={(['WITHDRAWAL', 'DEPOSIT'] as const).map((value) => ({
        value,
        label: t(`cashBook.movement.privateKinds.${value}`),
      }))}
      onChange={(privateKind) => update({ privateKind: privateKind as Values['privateKind'] })}
    />
  )
}

/** Change money and bank deposit, expense with voucher, other money in, private deposit and withdrawal. */
export function MovementDialog(props: Props) {
  const { t } = useTranslation('finance')
  const { book, registerId, kind, onClose } = props
  const [values, setValues] = useState<Values>({
    amount: '',
    direction: 'OUT',
    counterparty: 'BANK',
    targetRegisterId: '',
    text: '',
    vatRate: VAT_RATES[book.country]?.[0] ?? '0',
    voucher: null,
    privateKind: 'WITHDRAWAL',
  })
  const till = Number(book.registers.find((register) => register.id === registerId)?.expectedCash ?? 0)
  const blocker = movementBlocker(kind, values, book, till)
  const { submit, pending, waiting, error } = useMovementSubmit(props)
  const update = (patch: Partial<Values>) => setValues((current) => ({ ...current, ...patch }))

  return (
    <CashDialog
      title={t(`cashBook.actions.${kind}`)}
      hint={
        kind === 'otherIncome'
          ? { label: t('cashBook.movement.noDepositLabel'), text: t('cashBook.movement.noDeposit') }
          : undefined
      }
      submitLabel={waiting ? t('cashBook.movement.bookConfirmed') : t('cashBook.movement.book')}
      reason={blocker ? t(`cashBook.blockers.${blocker}`) : null}
      pending={pending}
      error={error}
      onSubmit={() => void submit(values)}
      onClose={onClose}
    >
      <KindFields {...props} values={values} update={update} />
      <AmountField label={t('cashBook.amount')} value={values.amount} onChange={(amount) => update({ amount })} />
      {leavesTill(kind, values) ? (
        <p className="text-xs text-muted-foreground">
          {t('cashBook.inTill', { amount: formatCurrency(till) })}
        </p>
      ) : null}
      {waiting ? (
        <p role="status" className="text-sm font-medium text-warning">
          {t('cashBook.movement.secondPerson')}
        </p>
      ) : null}
    </CashDialog>
  )
}
