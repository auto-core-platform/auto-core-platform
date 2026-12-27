import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import type { CashBookEntry } from '@/api/cash-book'
import { useCorrectPaymentMethod } from '@/api/cash-closing'
import { getErrorMessage } from '@/lib/error-utils'
import { generateId } from '@/lib/id'
import { CashDialog, SelectField, TextField } from './cash-dialog'

/** AUT-4491 "Zahlart berichtigen": reversal and new payment in one step. */
export function MethodDialog({ siteId, entry, onClose }: { siteId: string; entry: CashBookEntry; onClose: () => void }) {
  const { t } = useTranslation('finance')
  const [idempotencyKey] = useState(generateId)
  const byCard = Number(entry.card) !== 0
  const [kind, setKind] = useState<'CASH' | 'CARD'>(byCard && Number(entry.cash) === 0 ? 'CASH' : 'CARD')
  const [reason, setReason] = useState('')
  const [error, setError] = useState<string | null>(null)
  const correct = useCorrectPaymentMethod(siteId)
  return (
    <CashDialog
      title={t('closing.method.title', { number: entry.number })}
      hint={{ label: t('closing.method.hintLabel'), text: t('closing.method.kindHint') }}
      submitLabel={t('closing.method.submit')}
      reason={reason.trim() ? null : t('closing.blockers.reason')}
      pending={correct.isPending}
      error={error}
      onClose={onClose}
      onSubmit={() =>
        correct.mutate(
          { movementId: entry.id, idempotencyKey, kind, reason: reason.trim() },
          {
            onSuccess: () => {
              toast.success(t('cashBook.entry.correctionBooked'))
              onClose()
            },
            onError: (failure) => setError(getErrorMessage(failure, t('cashBook.failed'))),
          },
        )
      }
    >
      <SelectField
        label={t('closing.method.kind')}
        value={kind}
        options={[
          { value: 'CARD', label: t('closing.card') },
          { value: 'CASH', label: t('closing.cash') },
        ]}
        onChange={(value) => setKind(value as 'CASH' | 'CARD')}
      />
      <TextField label={t('closing.method.reason')} value={reason} onChange={setReason} />
    </CashDialog>
  )
}
