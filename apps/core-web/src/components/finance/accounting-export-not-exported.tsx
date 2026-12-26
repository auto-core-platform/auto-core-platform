import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { toast } from 'sonner'
import { useAccess } from '@/access/use-access'
import {
  fetchNotExportedControlSums,
  fetchNotExportedItems,
  useNotExportedSummary,
  useSetNotExportedMark,
  type NotExportedKind,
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
import { formatCurrency, formatDate, formatIsoDatePartsLocalized } from '@/lib/format/display'
import { NotExportedControlSums, useHasDifference } from './accounting-export-control-sums'
import { notExportedCsv, notExportedListCsv } from './accounting-export-not-exported-csv'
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
  const actions = useNotExportedEntryActions(entries, period)
  const hasDifference = useHasDifference(period)

  return (
    <section aria-labelledby="not-exported-title" className="mt-8 space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <h2 id="not-exported-title" className="text-lg font-semibold">
          {t('accountingExportReadiness.notExported.title')}
        </h2>
        <InfoHint label={t('accountingExportReadiness.notExported.hintLabel')}>
          {t('accountingExportReadiness.notExported.info')}
        </InfoHint>
        {entries.length > 0 ? (
          <RegistryActionButton
            action={actions.definitions.allCsv}
            record={{ entries }}
            runContext={actions.contexts.allCsv}
            access={actions.access}
            variant="outline"
            className="min-h-11 sm:ml-auto"
          />
        ) : null}
      </div>
      <SummaryState
        loading={summary.isLoading}
        error={summary.error}
        empty={summary.data?.length === 0 && !hasDifference}
      />
      <ul className="space-y-2">
        {entries.map((entry) => (
          <NotExportedRowCard key={entry.key} entry={entry} actions={actions} />
        ))}
      </ul>
      <NotExportedControlSums {...period} />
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

/** The items of every row on screen plus the control totals, in one file. */
async function downloadWholeList(entries: Entry[], period: NotExportedPeriod, t: TFunction<'finance'>) {
  try {
    const [groups, sums] = await Promise.all([
      Promise.all(
        entries.map(async (entry) => ({ kind: entry.kind as NotExportedKind, month: entry.month, items: await fetchNotExportedItems(entry) })),
      ),
      fetchNotExportedControlSums(period),
    ])
    downloadCsv(notExportedListCsv(groups, sums, t), `not-exported_${period.dateFrom}_${period.dateTo}.csv`)
  } catch (error) {
    toast.error(getErrorMessage(error))
  }
}

/** Mark, unmark and CSV for the rows, also offered in Cmd+K. */
function useNotExportedEntryActions(entries: Entry[], period: NotExportedPeriod) {
  const { t } = useTranslation('finance')
  const access = useAccess()
  const { mutate, isPending } = useSetNotExportedMark()
  const definitions = useMemo(() => createNotExportedActions<Entry>(t), [t])

  const { legalEntityId, dateFrom, dateTo } = period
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
    const allCsv = () => void downloadWholeList(entries, { legalEntityId, dateFrom, dateTo }, t)
    return {
      mark: { run: setMark(true) },
      unmark: { run: setMark(false) },
      csv: { run: (entry: Entry) => void csv(entry) },
      allCsv: { run: allCsv },
    }
  }, [mutate, t, entries, legalEntityId, dateFrom, dateTo])

  const records = useMemo(
    () => ({
      mark: { entries: entries.filter((entry) => !entry.mark) },
      unmark: { entries: entries.filter((entry) => entry.mark) },
      csv: { entries },
      allCsv: { entries },
    }),
    [entries],
  )

  const markDefinitions = useMemo(() => [definitions.mark], [definitions])
  const unmarkDefinitions = useMemo(() => [definitions.unmark], [definitions])
  const csvDefinitions = useMemo(() => [definitions.csv], [definitions])
  usePublishPageActions(markDefinitions, records.mark, contexts.mark, access)
  usePublishPageActions(unmarkDefinitions, records.unmark, contexts.unmark, access)
  usePublishPageActions(csvDefinitions, records.csv, contexts.csv, access)
  const allCsvDefinitions = useMemo(() => [definitions.allCsv], [definitions])
  usePublishPageActions(allCsvDefinitions, records.allCsv, contexts.allCsv, access)

  return { definitions, contexts, access, isPending }
}

function NotExportedRowCard({ entry, actions }: { entry: Entry; actions: ReturnType<typeof useNotExportedEntryActions> }) {
  const { t } = useTranslation('finance')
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
            date: formatDate(entry.mark.markedAt),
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
