import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import type { BankTransactionDirection, BankTransactionItem } from '@/api/useBankReconciliation'
import { Button } from '@/components/ui/button'
import { formatDateTime } from '@/lib/format'

const KINDS = [
  { value: 'CREDIT', labelKey: 'bankReconciliation.ignored.credits' },
  { value: 'DEBIT', labelKey: 'bankReconciliation.ignored.debits' },
] as const satisfies readonly { value: BankTransactionDirection; labelKey: string }[]

/** Separates manually ignored credits from debits skipped on import. */
export function IgnoredKindFilter({
  value,
  onChange,
}: {
  value: BankTransactionDirection
  onChange: (value: BankTransactionDirection) => void
}) {
  const { t } = useTranslation('finance')
  return (
    <div
      role="group"
      aria-label={t('bankReconciliation.ignored.filterLabel')}
      className="mb-4 flex flex-wrap gap-2"
    >
      {KINDS.map((kind) => (
        <Button
          key={kind.value}
          type="button"
          size="sm"
          variant={value === kind.value ? 'default' : 'outline'}
          aria-pressed={value === kind.value}
          className="max-sm:min-h-11"
          onClick={() => onChange(kind.value)}
        >
          {t(kind.labelKey)}
        </Button>
      ))}
    </div>
  )
}

/** Ignored by a person (credits and return debits always; debits when an ignore event exists), not skipped on import. */
export function isManuallyIgnored(
  tx: Pick<BankTransactionItem, 'status' | 'is_credit' | 'is_return_debit' | 'ignored_at'>,
) {
  return tx.status === 'IGNORED' && (tx.is_credit || tx.is_return_debit || tx.ignored_at != null)
}

/** A payment taken back by a return debit has no typed reason: the label is localized here (AUT-2912). */
function ignoredReason(t: TFunction<'finance'>, tx: BankTransactionItem): string {
  if (tx.ignored_return_debit_id) return t('bankReconciliation.returnDebit.takenBack')
  if (tx.ignored_filed_as === 'CUSTOMER_CREDIT') return t('bankReconciliation.money.filed')
  if (tx.ignored_filed_as === 'SUPPLIER_BONUS') return t('bankReconciliation.bonus.filed')
  if (tx.ignored_legacy_doc_no) return t('bankReconciliation.legacy.reason', { number: tx.ignored_legacy_doc_no })
  return tx.ignored_reason ?? t('bankReconciliation.ignored.noReason')
}

/** One compact line in the list: reason, who and when. */
export function IgnoredRowSummary({ tx }: { tx: BankTransactionItem }) {
  const { t } = useTranslation('finance')
  if (!isManuallyIgnored(tx)) return null
  const meta = [tx.ignored_by, tx.ignored_at ? formatDateTime(tx.ignored_at) : null].filter(Boolean)
  return (
    <div className="mt-1 space-y-0.5 text-xs text-muted-foreground" data-testid="bank-ignored-row">
      <p className="truncate">
        {t('bankReconciliation.ignored.reason')}: {ignoredReason(t, tx)}
      </p>
      {meta.length ? <p className="truncate">{meta.join(' · ')}</p> : null}
    </div>
  )
}

/** Detail block: reason, user and time of a manual ignore, or the note for skipped debits. */
export function IgnoredDetailInfo({ tx }: { tx: BankTransactionItem }) {
  const { t } = useTranslation('finance')
  if (tx.status !== 'IGNORED') return null
  if (!isManuallyIgnored(tx)) {
    return (
      <p className="rounded bg-muted/50 px-2.5 py-1.5 text-sm text-foreground" data-testid="bank-debit-note">
        {t('bankReconciliation.ignored.debitNote')}
      </p>
    )
  }
  return (
    <dl className="space-y-1 rounded bg-muted/50 px-2.5 py-1.5 text-sm" data-testid="bank-ignored-detail">
      <div className="flex flex-wrap gap-x-2">
        <dt className="text-xs text-muted-foreground">{t('bankReconciliation.ignored.reason')}:</dt>
        <dd className="min-w-0 break-words">{ignoredReason(t, tx)}</dd>
      </div>
      {tx.ignored_by ? (
        <div className="flex flex-wrap gap-x-2">
          <dt className="text-xs text-muted-foreground">{t('bankReconciliation.ignored.by')}:</dt>
          <dd className="min-w-0 break-all">{tx.ignored_by}</dd>
        </div>
      ) : null}
      {tx.ignored_at ? (
        <div className="flex flex-wrap gap-x-2">
          <dt className="text-xs text-muted-foreground">{t('bankReconciliation.ignored.at')}:</dt>
          <dd>{formatDateTime(tx.ignored_at)}</dd>
        </div>
      ) : null}
    </dl>
  )
}
