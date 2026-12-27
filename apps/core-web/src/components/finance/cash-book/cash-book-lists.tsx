import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import type { Access } from '@/access/access'
import {
  fetchRegisterEntry,
  fetchVoucher,
  useCashApprovals,
  useConfirmCashApproval,
  useCorrectCashEntry,
  useOlderCashRows,
  type CashApproval,
  type CashBookEntry,
  type CashSafeEntry,
} from '@/api/cash-book'
import { printRegisterReceipt } from '@/api/register-payments'
import { ReasonDialog } from '@/components/finance/TransferPaymentDialogs'
import { MethodDialog } from '@/components/finance/cash-book/method-dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Empty, EmptyDescription } from '@/components/ui/empty'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { createCashBookRowActions, type CashRowDefinition } from '@/features/actions/cash-book-actions'
import { getErrorMessage } from '@/lib/error-utils'
import { formatCurrency, formatDateTime } from '@/lib/format'
import { generateId } from '@/lib/id'
import { openDocumentInNewTab } from '@/lib/open-document'

function RowButton({ action, run, access }: { action: CashRowDefinition; run: () => void; access: Access }) {
  return (
    <RegistryActionButton
      action={action}
      record={action}
      runContext={{ run }}
      access={access}
      variant="ghost"
      size="sm"
      className="min-h-11"
    />
  )
}

type EntryProps = {
  siteId: string
  entry: CashBookEntry
  access: Access
  onCorrect: (entry: CashBookEntry) => void
  onCorrectMethod: (entry: CashBookEntry) => void
}

function EntryTitle({ entry }: { entry: CashBookEntry }) {
  const { t } = useTranslation('finance')
  const place = entry.counterparty ? ` · ${t(`cashBook.places.${entry.counterparty as 'BANK'}`)}` : ''
  return (
    <div className="flex flex-wrap items-baseline gap-x-2">
      <span className="font-medium">
        {t(`cashBook.kinds.${entry.kind as 'TRANSIT'}`)}
        {place}
      </span>
      {entry.reference ? <span className="break-all text-muted-foreground">{entry.reference}</span> : null}
      {entry.isCorrection ? <Badge variant="outline">{t('cashBook.entry.correction')}</Badge> : null}
      {entry.corrected ? <Badge variant="outline">{t('cashBook.entry.corrected')}</Badge> : null}
      {entry.state === 'UNSIGNED_TSE_FAILURE' ? <Badge variant="outline">{t('cashBook.entry.unsigned')}</Badge> : null}
      {entry.state === 'UNSIGNED_REPLAY_PENDING' ? <Badge variant="outline">{t('cashBook.entry.waiting')}</Badge> : null}
    </div>
  )
}

function amountText(entry: CashBookEntry, card: string): string {
  return Number(entry.card) !== 0 ? `${formatCurrency(Number(entry.card))} ${card}` : formatCurrency(Number(entry.cash))
}

function EntryRow({ siteId, entry, access, onCorrect, onCorrectMethod }: EntryProps) {
  const { t } = useTranslation('finance')
  const actions = useMemo(() => createCashBookRowActions(t), [t])
  const open = async (load: () => Promise<Blob>, name: string) => {
    try {
      await openDocumentInNewTab(load, name)
    } catch (error) {
      toast.error(getErrorMessage(error, t('cashBook.failed')))
    }
  }
  const print = () =>
    open(async () => {
      await fetchRegisterEntry(siteId, entry.id)
      return printRegisterReceipt(siteId, entry.id, 'THERMAL')
    }, `Beleg-${entry.number}.pdf`)

  return (
    <li className="space-y-1 py-3 text-sm">
      <div className="flex items-start justify-between gap-3">
        <EntryTitle entry={entry} />
        <span className="whitespace-nowrap font-medium tabular-nums">{amountText(entry, t('cashBook.entry.card'))}</span>
      </div>
      <p className="break-words text-xs text-muted-foreground">
        {[`#${entry.number}`, formatDateTime(entry.createdAt), entry.reason].filter(Boolean).join(' · ')}
      </p>
      <div className="flex flex-wrap gap-1">
        {entry.hasReceipt ? <RowButton action={actions.printReceipt} access={access} run={() => void print()} /> : null}
        {entry.hasVoucher ? (
          <RowButton
            action={actions.voucher}
            access={access}
            run={() => void open(() => fetchVoucher(siteId, entry.id), `Voucher-${entry.number}`)}
          />
        ) : null}
        {entry.correctable ? <RowButton action={actions.correct} access={access} run={() => onCorrect(entry)} /> : null}
        {entry.methodCorrectable ? (
          <RowButton action={actions.correctMethod} access={access} run={() => onCorrectMethod(entry)} />
        ) : null}
      </div>
    </li>
  )
}

function CorrectDialog({ siteId, entry, onClose }: { siteId: string; entry: CashBookEntry; onClose: () => void }) {
  const { t } = useTranslation('finance')
  const [idempotencyKey] = useState(generateId)
  const correct = useCorrectCashEntry(siteId)
  return (
    <ReasonDialog
      open
      title={t('cashBook.entry.correctTitle', { number: entry.number })}
      pending={correct.isPending}
      onClose={onClose}
      onSubmit={(reason) =>
        correct.mutate(
          { movementId: entry.id, idempotencyKey, reason },
          {
            onSuccess: () => {
              toast.success(t('cashBook.entry.correctionBooked'))
              onClose()
            },
            onError: (error) => toast.error(getErrorMessage(error, t('cashBook.failed'))),
          },
        )
      }
    />
  )
}

export function OlderButton({ older }: { older: { hasMore: boolean; loading: boolean; failed: boolean; loadMore: () => void } }) {
  const { t } = useTranslation('finance')
  if (!older.hasMore) return null
  return (
    <div className="flex flex-col items-center gap-1 pt-2">
      {older.failed ? (
        <p role="alert" className="text-sm text-destructive">
          {t('cashBook.failed')}
        </p>
      ) : null}
      <Button variant="outline" className="min-h-11" disabled={older.loading} onClick={older.loadMore} data-action-exempt="ui-state">
        {t('cashBook.loadMore')}
      </Button>
    </div>
  )
}

type ListProps<Row> = { siteId: string; registerId: string; entries: Row[]; nextCursor: string | null }

export function CashBookEntries({
  siteId,
  registerId,
  entries,
  nextCursor,
  access,
}: ListProps<CashBookEntry> & { access: Access }) {
  const { t } = useTranslation('finance')
  const older = useOlderCashRows(siteId, registerId, 'entries', nextCursor)
  const [correcting, setCorrecting] = useState<CashBookEntry | null>(null)
  const [methodEntry, setMethodEntry] = useState<CashBookEntry | null>(null)
  return (
    <section className="rounded-lg border bg-card p-4" aria-label={t('cashBook.entries')}>
      <h2 className="font-medium">{t('cashBook.entries')}</h2>
      {entries.length === 0 ? (
        <Empty>
          <EmptyDescription>{t('cashBook.empty')}</EmptyDescription>
        </Empty>
      ) : (
        <ul className="divide-y">
          {[...entries, ...older.rows].map((entry) => (
            <EntryRow
              key={entry.id}
              siteId={siteId}
              entry={entry}
              access={access}
              onCorrect={setCorrecting}
              onCorrectMethod={setMethodEntry}
            />
          ))}
        </ul>
      )}
      <OlderButton older={older} />
      {correcting ? <CorrectDialog siteId={siteId} entry={correcting} onClose={() => setCorrecting(null)} /> : null}
      {methodEntry ? <MethodDialog siteId={siteId} entry={methodEntry} onClose={() => setMethodEntry(null)} /> : null}
    </section>
  )
}

export function SafeHistory({ siteId, registerId, entries, nextCursor }: ListProps<CashSafeEntry>) {
  const { t } = useTranslation('finance')
  const older = useOlderCashRows(siteId, registerId, 'safeEntries', nextCursor)
  if (entries.length === 0) return null
  return (
    <section className="rounded-lg border bg-card p-4" aria-label={t('cashBook.safe.history')}>
      <h2 className="font-medium">{t('cashBook.safe.history')}</h2>
      <ul className="divide-y">
        {[...entries, ...older.rows].map((entry) => (
          <li key={entry.id} className="flex items-start justify-between gap-3 py-2 text-sm">
            <div className="min-w-0">
              <p>{t(`cashBook.safe.kinds.${entry.kind as 'COUNT'}`)}</p>
              <p className="break-words text-xs text-muted-foreground">
                {[formatDateTime(entry.createdAt), entry.userName, entry.note].filter(Boolean).join(' · ')}
              </p>
            </div>
            <span className="whitespace-nowrap tabular-nums">{formatCurrency(Number(entry.amount))}</span>
          </li>
        ))}
      </ul>
      <OlderButton older={older} />
    </section>
  )
}

/** Requests above the company's limit that wait for a second person (AUT-4575). */
export function PendingApprovals({ siteId, registerId, access }: { siteId: string; registerId: string; access: Access }) {
  const { t } = useTranslation('finance')
  const actions = useMemo(() => createCashBookRowActions(t), [t])
  const allowed = actions.confirmApproval.isAllowed(access)
  const approvals = useCashApprovals(siteId, registerId, allowed)
  const confirm = useConfirmCashApproval(siteId, registerId)
  const waiting: CashApproval[] = approvals.data?.data ?? []
  if (!allowed || waiting.length === 0) return null
  const run = (approvalId: string) =>
    confirm.mutate(approvalId, {
      onSuccess: () => toast.success(t('cashBook.approvals.confirmed')),
      onError: (error) => toast.error(getErrorMessage(error, t('cashBook.failed'))),
    })
  return (
    <section className="rounded-lg border border-warning bg-card p-4" aria-label={t('cashBook.approvals.title')}>
      <h2 className="font-medium">{t('cashBook.approvals.title')}</h2>
      <ul className="divide-y">
        {waiting.map((approval) => (
          <li key={approval.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
            <span>
              {[approval.requestedByName, formatCurrency(approval.amount)].join(' · ')}
            </span>
            <RowButton action={actions.confirmApproval} access={access} run={() => run(approval.id)} />
          </li>
        ))}
      </ul>
    </section>
  )
}
