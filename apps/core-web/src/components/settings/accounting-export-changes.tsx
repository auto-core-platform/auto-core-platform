import type { LegacyColumnDef as ColumnDef } from '@tanstack/react-table/legacy'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import type { components } from '@/api/generated/openapi'
import type { AccountingExportSummaryDto } from '@/api/useAccountingExports'
import { formatDateTime, formatIsoDateOnly } from '@/lib/format'

export type ExportChanges = components['schemas']['AccountingExportChangesDto']
type Overlap = components['schemas']['AccountingExportOverlapSummaryDto']

const GROUPS = ['cancelled', 'changed', 'added'] as const

function changeCount(changes: ExportChanges): number {
  return GROUPS.reduce((sum, group) => sum + changes[group].length, 0)
}

/** History column; the wrapper keeps the sentence readable in the table and on the phone card. */
export function changesColumn(t: TFunction<'settings'>): ColumnDef<AccountingExportSummaryDto> {
  return {
    id: 'changes',
    meta: { mobile: 'details' },
    enableSorting: false,
    header: t('accountingExport.history.columns.changes'),
    cell: ({ row }) => (
      <div className="min-w-[11rem]">
        <ChangesLine changes={row.original.changesSinceRun} />
      </div>
    ),
  }
}

/** One line per run: "Seitdem geändert: 1 storniert, 0 geändert, 0 neu". */
export function ChangesLine({ changes }: { changes: ExportChanges | null | undefined }) {
  const { t } = useTranslation('settings')
  if (!changes) return <span>—</span>
  if (changeCount(changes) === 0) {
    return <span className="text-muted-foreground">{t('accountingExport.changes.none')}</span>
  }
  return (
    <span className="font-medium text-warning">
      {t('accountingExport.changes.summary', {
        cancelled: changes.cancelled.length,
        changed: changes.changed.length,
        added: changes.added.length,
      })}
    </span>
  )
}

/** The line plus the documents behind each number. */
export function ChangesDetail({ changes }: { changes: ExportChanges | null | undefined }) {
  const { t } = useTranslation('settings')
  if (!changes) return null
  return (
    <div className="space-y-2" data-testid="accounting-export-changes">
      <p>
        <ChangesLine changes={changes} />
      </p>
      {GROUPS.filter((group) => changes[group].length > 0).map((group) => (
        <div key={group}>
          <p className="text-muted-foreground">{t(`accountingExport.changes.groups.${group}`)}</p>
          <ul className="list-disc pl-5">
            {changes[group].map((document) => (
              <li key={`${document.kind}-${document.id}-${document.date}`} className="break-words">
                {t(`accountingExport.leftOut.kind.${document.kind}`)}{' '}
                <span className="font-mono text-xs">{document.number ?? t('accountingExport.leftOut.noNumber')}</span>
                {' · '}
                {formatIsoDateOnly(document.date)}
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  )
}

/** Second-export dialog: what differs from each overlapping run. */
export function OverlapDialogChanges({ preview }: { preview: { overlaps: Overlap[] } | null }) {
  const { t } = useTranslation('settings')
  return (
    <div className="max-h-[40vh] space-y-3 overflow-y-auto text-sm">
      {(preview?.overlaps ?? []).map((overlap) => (
        <div key={overlap.id} className="space-y-1">
          <p className="font-medium">
            {t('accountingExport.changes.run', { createdAt: formatDateTime(overlap.createdAt) })}
          </p>
          <ChangesDetail changes={overlap.changesSinceRun} />
        </div>
      ))}
    </div>
  )
}
