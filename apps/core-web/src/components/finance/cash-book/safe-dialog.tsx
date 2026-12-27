import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useBookSafe, type SafeRequest } from '@/api/cash-book'
import { getErrorMessage } from '@/lib/error-utils'
import { formatCurrency } from '@/lib/format'
import { generateId } from '@/lib/id'
import { apiAmount, type CashBlocker } from './cash-book-form'
import { AmountField, CashDialog, TextField } from './cash-dialog'

type Props = { siteId: string; balance: number; kind: 'safeDeposit' | 'safeCount'; onClose: () => void }

function safeBlocker(kind: Props['kind'], amount: string | null, balance: number, note: string): CashBlocker | null {
  if (amount === null) return 'amount'
  if (kind === 'safeDeposit') return Number(amount) > balance ? 'safeShort' : null
  return Number(amount) !== balance && !note.trim() ? 'note' : null
}

/** Safe to bank (no till, no signature) and the count of the safe; a difference needs a note (AUT-4490). */
export function SafeDialog({ siteId, balance, kind, onClose }: Props) {
  const { t } = useTranslation('finance')
  const [idempotencyKey] = useState(generateId)
  const [text, setText] = useState('')
  const [note, setNote] = useState('')
  const [error, setError] = useState<string | null>(null)
  const book = useBookSafe(siteId)
  const counting = kind === 'safeCount'
  const amount = apiAmount(text, counting)
  const blocker = safeBlocker(kind, amount, balance, note)
  const difference = counting && amount !== null ? Math.round((Number(amount) - balance) * 100) / 100 : 0

  const submit = async () => {
    const request: SafeRequest = counting
      ? { kind: 'counts', body: { idempotencyKey, counted: amount ?? '', ...(note.trim() ? { note: note.trim() } : {}) } }
      : { kind: 'bank-deposits', body: { idempotencyKey, amount: amount ?? '' } }
    setError(null)
    try {
      await book.mutateAsync(request)
      toast.success(t('cashBook.booked'))
      onClose()
    } catch (failure) {
      setError(getErrorMessage(failure, t('cashBook.failed')))
    }
  }

  return (
    <CashDialog
      title={t(`cashBook.actions.${kind}`)}
      submitLabel={counting ? t('cashBook.safe.saveCount') : t('cashBook.movement.book')}
      reason={blocker ? t(`cashBook.blockers.${blocker}`) : null}
      pending={book.isPending}
      error={error}
      onSubmit={() => void submit()}
      onClose={onClose}
    >
      <p className="text-sm text-muted-foreground">{t('cashBook.safe.shouldBe', { amount: formatCurrency(balance) })}</p>
      <AmountField label={t(counting ? 'cashBook.safe.counted' : 'cashBook.amount')} value={text} onChange={setText} />
      {difference !== 0 ? (
        <>
          <p className="text-sm font-medium text-warning">
            {t('cashBook.safe.difference', { amount: formatCurrency(difference) })}
          </p>
          <TextField label={t('cashBook.safe.note')} value={note} onChange={setNote} />
        </>
      ) : null}
    </CashDialog>
  )
}
