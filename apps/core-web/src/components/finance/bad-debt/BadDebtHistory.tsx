import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { fetchBadDebtEvidence, useReverseBadDebt, type BadDebtEntry } from '@/api/useBadDebts'
import { CashDialog } from '@/components/finance/cash-book/cash-dialog'
import { ReversalDateField } from '@/components/finance/reversal-date-field'
import { chosenReversalDate } from '@/components/finance/reversal-date'
import { SIDE_ACTION } from '@/components/document/SideCardHeader'
import { StatusBadge } from '@/components/status/StatusBadge'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { createInvoiceSettlementActions } from '@/features/actions/invoice-settlement-actions'
import { usePublishCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import { todayInputValue } from '@/lib/date-utils'
import { triggerBlobDownload } from '@/lib/download'
import { getErrorMessage } from '@/lib/error-utils'
import { formatCurrency, formatIsoDateOnlyLocalized } from '@/lib/format'
import { cn } from '@/lib/utils'

const isStanding = (entry: BadDebtEntry) => entry.reason !== 'RECOVERY' && !entry.reversedOn

/** The counter entry keeps the VAT month of the write-off, which may already be filed. */
function EarlierVatMonthWarning({ uncollectibleOn, reversalDate }: { uncollectibleOn: string | null; reversalDate: string }) {
  const { t } = useTranslation('finance')
  if (!uncollectibleOn || uncollectibleOn.slice(0, 7) >= reversalDate.slice(0, 7)) return null
  const [year, month] = uncollectibleOn.split('-')
  return <p role="status" className="text-sm font-medium text-warning">{t('badDebt.reversalVatMonth', { month: `${month}/${year}` })}</p>
}

function ReverseBadDebtDialog({ invoiceId, entry, onClose }: { invoiceId: string; entry: BadDebtEntry; onClose: () => void }) {
  const { t } = useTranslation('finance')
  const reverse = useReverseBadDebt(invoiceId)
  const [date, setDate] = useState(todayInputValue)
  return (
    <CashDialog
      title={t('badDebt.reverseTitle')}
      submitLabel={t('badDebt.reverseSubmit')}
      reason={null}
      pending={reverse.isPending}
      error={reverse.error ? getErrorMessage(reverse.error, t('badDebt.reverseFailed')) : null}
      onClose={onClose}
      onSubmit={() =>
        reverse.mutate(
          { writeOffId: entry.id, reversalDate: chosenReversalDate(date) },
          {
            onSuccess: () => {
              toast.success(t('badDebt.reversed'))
              onClose()
            },
          },
        )
      }
    >
      <p className="text-sm text-muted-foreground">{formatCurrency(Number(entry.amount))}</p>
      <ReversalDateField value={date} onChange={setDate} minDate={entry.bookedOn} hint={t('badDebt.reversalDateHint')} />
      <EarlierVatMonthWarning uncollectibleOn={entry.uncollectibleOn} reversalDate={date || todayInputValue()} />
    </CashDialog>
  )
}

/** The counter entry and the evidence download, for the row buttons and (with one standing write-off) for Cmd+K. */
function useEntryActions(invoiceId: string, entries: readonly BadDebtEntry[]) {
  const { t } = useTranslation('finance')
  const access = useAccess()
  const [reversing, setReversing] = useState<BadDebtEntry | null>(null)
  const actions = createInvoiceSettlementActions(t)
  const download = async (entry: BadDebtEntry) => {
    try {
      triggerBlobDownload(await fetchBadDebtEvidence(invoiceId, entry.id), entry.evidenceFileName ?? entry.id)
    } catch (error) {
      toast.error(getErrorMessage(error, t('badDebt.evidenceFailed')))
    }
  }
  const standing = entries.filter(isStanding)
  const only = standing.length === 1 ? standing[0] : undefined
  const record = useMemo(() => ({ id: invoiceId }), [invoiceId])
  const context = { run: () => only && setReversing(only) }
  usePublishCurrentRecordActions('invoice', record, only ? [actions.reverseBadDebt] : [], context, access, '')
  // Entries come oldest first: the palette downloads the latest proof.
  const proven = [...entries].reverse().find((entry) => entry.evidenceFileName)
  const evidenceContext = { run: () => proven && void download(proven) }
  usePublishCurrentRecordActions('invoice', record, proven ? [actions.badDebtEvidence] : [], evidenceContext, access, '')
  return { actions, access, record, reversing, setReversing, download }
}

type RowActions = ReturnType<typeof useEntryActions>

function EntryButtons({ entry, actions, access, record, setReversing, download }: { entry: BadDebtEntry } & RowActions) {
  const canWrite = can(access, 'invoice.bad_debt.write')
  return (
    <div className="flex flex-wrap gap-2 empty:hidden">
      {canWrite && entry.evidenceFileName ? (
        <RegistryActionButton
          action={actions.badDebtEvidence}
          record={record}
          runContext={{ run: () => void download(entry) }}
          access={access}
          size="sm"
          className={SIDE_ACTION}
        />
      ) : null}
      {isStanding(entry) ? (
        <RegistryActionButton
          action={actions.reverseBadDebt}
          record={record}
          runContext={{ run: () => setReversing(entry) }}
          access={access}
          size="sm"
          className={SIDE_ACTION}
        />
      ) : null}
    </div>
  )
}

/** "Verlust … · USt …", the fees without VAT and who booked it when. */
function useEntryLines(entry: BadDebtEntry) {
  const { t, i18n } = useTranslation('finance')
  const day = (value: string) => formatIsoDateOnlyLocalized(value, i18n.language)
  return [
    entry.uncollectibleOn ? t('badDebt.history.since', { date: day(entry.uncollectibleOn) }) : null,
    t('badDebt.history.split', { net: formatCurrency(Number(entry.net)), tax: formatCurrency(Number(entry.tax)) }),
    entry.feeAmount ? t('badDebt.history.fee', { amount: formatCurrency(Number(entry.feeAmount)) }) : null,
    [t('badDebt.history.booked', { date: day(entry.bookedOn) }), entry.createdByName].filter(Boolean).join(' · '),
    entry.reversedOn ? t('badDebt.history.reversedOn', { date: day(entry.reversedOn) }) : null,
  ].filter((line): line is string => line !== null)
}

function EntryRow({ entry, ...actions }: { entry: BadDebtEntry } & RowActions) {
  const { t } = useTranslation('finance')
  const lines = useEntryLines(entry)
  return (
    <li className="space-y-1 py-2" data-testid="bad-debt-entry">
      <div className="flex items-baseline justify-between gap-2">
        <span className="min-w-0 font-medium">
          {entry.reason === 'RECOVERY' ? t('badDebt.history.recovery') : t(`badDebt.reasons.${entry.reason}`)}
        </span>
        <span className={cn('shrink-0 font-medium tabular-nums', entry.reversedOn && 'text-muted-foreground line-through')}>
          {formatCurrency(Number(entry.amount))}
        </span>
      </div>
      {lines.map((line) => <p key={line} className="text-xs text-muted-foreground">{line}</p>)}
      {entry.reversedOn ? <StatusBadge status="REVERSED" label={t('badDebt.history.reversedBadge')} /> : null}
      <EntryButtons entry={entry} {...actions} />
    </li>
  )
}

/** Write-offs of the invoice and the money that still came in on them (AUT-4237). */
export function BadDebtHistory({ invoiceId, entries }: { invoiceId: string; entries: readonly BadDebtEntry[] }) {
  const { t } = useTranslation('finance')
  const actions = useEntryActions(invoiceId, entries)
  if (entries.length === 0) return null
  return (
    <section className="border-t pt-2 first:border-t-0">
      <h3 className="text-sm font-medium">{t('badDebt.history.title')}</h3>
      <ul className="divide-y">
        {entries.map((entry) => <EntryRow key={entry.id} entry={entry} {...actions} />)}
      </ul>
      {actions.reversing ? (
        <ReverseBadDebtDialog invoiceId={invoiceId} entry={actions.reversing} onClose={() => actions.setReversing(null)} />
      ) : null}
    </section>
  )
}
