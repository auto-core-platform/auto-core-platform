import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useAccess } from '@/access/use-access'
import {
  fetchNotExportedItems,
  useNotExportedSummary,
  useSetNotExportedMark,
  type NotExportedPeriod,
  type NotExportedRow,
} from '@/api/useAccountingExportNotExported'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { InfoHint } from '@/components/ui/info-hint'
import { createNotExportedActions } from '@/features/actions/accounting-export-readiness-actions'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { usePublishPageActions } from '@/features/actions/use-current-record-actions'
import { downloadCsv } from '@/lib/csv'
import { getErrorMessage } from '@/lib/error-utils'
import { formatCurrency, formatIsoDateOnlyLocalized, formatIsoDatePartsLocalized } from '@/lib/format/display'
import { notExportedCsv } from './accounting-export-not-exported-csv'
import { NotExportedItems } from './accounting-export-not-exported-items'

type Entry = NotExportedRow & { key: string; label: string; legalEntityId: string }

/** Events of the period's months that are not in the booking file and must be booked by hand (AUT-4527). */
export function AccountingExportNotExported(period: NotExportedPeriod) {
  const { t, i18n } = useTranslation('finance')
  const summary = useNotExportedSummary(period)
  const { legalEntityId } = period
  const entries = useMemo(
    () =>
      (summary.data ?? []).map((row): Entry => {
        const month = formatIsoDatePartsLocalized(`${row.month}-01`, i18n.language, { month: 'long', year: 'numeric' })
        const kind = t(`accountingExportReadiness.notExported.kinds.${row.kind}`)
        return { ...row, legalEntityId, key: `${row.month}.${row.kind}`, label: `${kind} · ${month}` }
      }),
    [summary.data, legalEntityId, t, i18n.language],
  )
  const actions = useNotExportedEntryActions(entries)

  return (
    <section aria-labelledby="not-exported-title" className="mt-8 space-y-3">
      <div className="flex items-center gap-2">
        <h2 id="not-exported-title" className="text-lg font-semibold">
          {t('accountingExportReadiness.notExported.title')}
        </h2>
        <InfoHint label={t('accountingExportReadiness.notExported.hintLabel')}>
          {t('accountingExportReadiness.notExported.hint')}
        </InfoHint>
      </div>
      <SummaryState loading={summary.isLoading} error={summary.error} empty={summary.data?.length === 0} />
      <ul className="space-y-2">
        {entries.map((entry) => (
          <NotExportedRowCard key={entry.key} entry={entry} actions={actions} />
        ))}
      </ul>
    </section>
  )
}

function SummaryState({ loading, error, empty }: { loading: boolean; error: unknown; empty: boolean }) {
  const { t } = useTranslation('finance')
  if (error) {
    return (
      <Alert variant="destructive">
        <AlertDescription>{getErrorMessage(error, t('accountingExportReadiness.notExported.loadError'))}</AlertDescription>
      </Alert>
    )
  }
  if (loading) return <p className="text-sm text-muted-foreground">{t('accountingExportReadiness.notExported.loading')}</p>
  return empty ? <p className="text-sm">{t('accountingExportReadiness.notExported.nothingMissing')}</p> : null
}

/** Mark, unmark and CSV for the rows, also offered in Cmd+K. */
function useNotExportedEntryActions(entries: Entry[]) {
  const { t } = useTranslation('finance')
  const access = useAccess()
  const { mutate, isPending } = useSetNotExportedMark()
  const definitions = useMemo(() => createNotExportedActions<Entry>(t), [t])

  const contexts = useMemo(() => {
    const setMark = (marked: boolean) => (entry: Entry) =>
      mutate(
        { target: { legalEntityId: entry.legalEntityId, month: entry.month, kind: entry.kind }, marked },
        { onError: (error) => toast.error(getErrorMessage(error)) },
      )
    const csv = async (entry: Entry) => {
      try {
        const items = await fetchNotExportedItems(entry)
        downloadCsv(notExportedCsv(items, t), `${entry.kind.toLowerCase()}_${entry.month}.csv`)
      } catch (error) {
        toast.error(getErrorMessage(error))
      }
    }
    return { mark: { run: setMark(true) }, unmark: { run: setMark(false) }, csv: { run: (entry: Entry) => void csv(entry) } }
  }, [mutate, t])

  const records = useMemo(
    () => ({
      mark: { entries: entries.filter((entry) => !entry.mark) },
      unmark: { entries: entries.filter((entry) => entry.mark) },
      csv: { entries },
    }),
    [entries],
  )

  const markDefinitions = useMemo(() => [definitions.mark], [definitions])
  const unmarkDefinitions = useMemo(() => [definitions.unmark], [definitions])
  const csvDefinitions = useMemo(() => [definitions.csv], [definitions])
  usePublishPageActions(markDefinitions, records.mark, contexts.mark, access)
  usePublishPageActions(unmarkDefinitions, records.unmark, contexts.unmark, access)
  usePublishPageActions(csvDefinitions, records.csv, contexts.csv, access)

  return { definitions, contexts, access, isPending }
}

function NotExportedRowCard({ entry, actions }: { entry: Entry; actions: ReturnType<typeof useNotExportedEntryActions> }) {
  const { t, i18n } = useTranslation('finance')
  const [open, setOpen] = useState(false)
  const { definitions, contexts, access, isPending } = actions
  const record = { entries: [entry] }
  const markAction = entry.mark ? 'unmark' : 'mark'

  return (
    <li className="rounded-md border bg-card p-3" data-testid={`not-exported-${entry.key}`}>
      <p className="font-medium">{entry.label}</p>
      <p className="text-sm tabular-nums text-muted-foreground">{totalsText(entry, t)}</p>
      {entry.mark ? (
        <p className="text-sm">
          {t('accountingExportReadiness.notExported.markedBy', {
            name: entry.mark.markedByName ?? t('accountingExportReadiness.notExported.unknownUser'),
            date: formatIsoDateOnlyLocalized(entry.mark.markedAt.slice(0, 10), i18n.language),
          })}
        </p>
      ) : null}
      <div className="mt-2 flex flex-wrap gap-2">
        <Button
          type="button"
          variant="outline"
          className="min-h-11"
          data-action-exempt="ui-state"
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
        >
          {t('accountingExportReadiness.notExported.items')}
        </Button>
        <RegistryActionButton
          action={definitions.csv}
          record={record}
          runContext={contexts.csv}
          access={access}
          variant="outline"
          className="min-h-11"
        />
        <RegistryActionButton
          action={definitions[markAction]}
          record={record}
          runContext={contexts[markAction]}
          access={access}
          variant="outline"
          className="min-h-11"
          disabled={isPending}
        />
      </div>
      {open ? <NotExportedItems target={entry} /> : null}
    </li>
  )
}

function totalsText(entry: Entry, t: ReturnType<typeof useTranslation<'finance'>>['t']): string {
  const parts = [t('accountingExportReadiness.notExported.entries', { count: entry.count })]
  parts.push(entry.total === null ? t('accountingExportReadiness.notExported.noCost') : formatCurrency(entry.total))
  if (entry.total !== null && entry.withoutCostCount > 0) {
    parts.push(t('accountingExportReadiness.notExported.withoutCost', { count: entry.withoutCostCount }))
  }
  return parts.join(' · ')
}
