import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import type { Access } from '@/access/access'
import { fetchClosingPdf, useCashClosings, useCashReport, useExplainTerminal, type CashClosing } from '@/api/cash-closing'
import { Badge } from '@/components/ui/badge'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { createClosingActions, type ClosingDefinition } from '@/features/actions/cash-closing-actions'
import { getErrorMessage } from '@/lib/error-utils'
import { formatDate, formatDateTime } from '@/lib/format'
import { openDocumentInNewTab } from '@/lib/open-document'
import { OlderButton } from './cash-book-lists'
import { CashDialog, TextField } from './cash-dialog'
import { money } from './closing-summary'

type Scope = { siteId: string; registerId: string; access: Access }

/** Says that an earlier day waits to be closed before the first payment of today. */
export function OpenDayNotice({ siteId, registerId, access }: Scope) {
  const { t } = useTranslation('finance')
  const actions = useMemo(() => createClosingActions(t), [t])
  const report = useCashReport(siteId, registerId, actions.printClosing.isAllowed(access))
  const day = report.data?.openDayBefore
  if (!day) return null
  return (
    <p role="alert" className="rounded-lg border border-warning bg-card p-3 text-sm">
      {t('closing.openDay', { day: formatDate(day) })}
    </p>
  )
}

function ExplainDialog({ siteId, registerId, closing, onClose }: Omit<Scope, 'access'> & { closing: CashClosing; onClose: () => void }) {
  const { t } = useTranslation('finance')
  const [note, setNote] = useState('')
  const [error, setError] = useState<string | null>(null)
  const explain = useExplainTerminal(siteId, registerId)
  return (
    <CashDialog
      title={t('closing.explainTitle', { number: closing.number })}
      submitLabel={t('closing.explainSubmit')}
      reason={note.trim() ? null : t('closing.blockers.explanation')}
      pending={explain.isPending}
      error={error}
      onClose={onClose}
      onSubmit={() =>
        explain.mutate(
          { closingId: closing.id, note: note.trim() },
          { onSuccess: onClose, onError: (failure) => setError(getErrorMessage(failure, t('cashBook.failed'))) },
        )
      }
    >
      <TextField label={t('closing.explanation')} value={note} onChange={setNote} />
    </CashDialog>
  )
}

function RowButton({ action, run, access }: { action: ClosingDefinition; run: () => void; access: Access }) {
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

function ClosingRow({ siteId, registerId, access, closing, onExplain }: Scope & { closing: CashClosing; onExplain: () => void }) {
  const { t } = useTranslation('finance')
  const actions = useMemo(() => createClosingActions(t), [t])
  const print = async () => {
    try {
      await openDocumentInNewTab(() => fetchClosingPdf(siteId, registerId, closing.id), `Kassenabschluss-${closing.number}.pdf`)
    } catch (error) {
      toast.error(getErrorMessage(error, t('cashBook.failed')))
    }
  }
  return (
    <li className="space-y-1 py-3 text-sm">
      <div className="flex items-start justify-between gap-3">
        <div className="flex flex-wrap items-baseline gap-x-2">
          <span className="font-medium">{t('closing.number', { number: closing.number })}</span>
          {closing.secondPerson === 'OPEN' ? <Badge variant="outline">{t('closing.secondPersonOpen')}</Badge> : null}
          {closing.terminalOpen ? (
            <Badge variant="outline">
              {t('closing.terminalOpen', { amount: money(closing.terminalDifference ?? '0') })}
            </Badge>
          ) : null}
        </div>
        <span className="whitespace-nowrap font-medium tabular-nums">{money(closing.countedCash)}</span>
      </div>
      <p className="break-words text-xs text-muted-foreground">
        {[
          formatDateTime(closing.periodEnd),
          closing.userName,
          Number(closing.difference) === 0 ? null : t('closing.difference', { amount: money(closing.difference) }),
          closing.differenceNote,
        ]
          .filter(Boolean)
          .join(' · ')}
      </p>
      <div className="flex flex-wrap gap-1">
        <RowButton action={actions.printClosing} access={access} run={() => void print()} />
        {closing.terminalOpen ? <RowButton action={actions.explainTerminal} access={access} run={onExplain} /> : null}
      </div>
    </li>
  )
}

export function ClosingList({ siteId, registerId, access }: Scope) {
  const { t } = useTranslation('finance')
  const actions = useMemo(() => createClosingActions(t), [t])
  const closings = useCashClosings(siteId, registerId, actions.printClosing.isAllowed(access))
  const [explaining, setExplaining] = useState<CashClosing | null>(null)
  const rows = closings.data?.pages.flatMap((page) => page.data) ?? []
  if (rows.length === 0) return null
  return (
    <section className="rounded-lg border bg-card p-4" aria-label={t('closing.list')}>
      <h2 className="font-medium">{t('closing.list')}</h2>
      <ul className="divide-y">
        {rows.map((closing) => (
          <ClosingRow
            key={closing.id}
            siteId={siteId}
            registerId={registerId}
            access={access}
            closing={closing}
            onExplain={() => setExplaining(closing)}
          />
        ))}
      </ul>
      <OlderButton
        older={{
          hasMore: closings.hasNextPage,
          loading: closings.isFetching,
          failed: closings.isFetchNextPageError,
          loadMore: () => void closings.fetchNextPage(),
        }}
      />
      {explaining ? (
        <ExplainDialog siteId={siteId} registerId={registerId} closing={explaining} onClose={() => setExplaining(null)} />
      ) : null}
    </section>
  )
}
