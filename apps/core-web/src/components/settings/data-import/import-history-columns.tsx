import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import type { LegacyColumnDef as ColumnDef } from '@tanstack/react-table/legacy'

import type { ImportJobListItem } from '@/api/imports'
import { StatusBadge } from '@/components/status/StatusBadge'
import { formatDateTime, formatNumber } from '@/lib/format'
import { isOpenItemSnapshotNotApplied } from './import-wizard-logic'
import { formatImportEntityTypeLabel } from '@/lib/i18n/enum-labels'
import type { ImplementedImportEntityType } from '@/lib/i18n/enum-registry'

/** Columns of the import history table; on a phone the shared list mode shows file, entity, status and date. */
export function createImportHistoryColumns(
  t: TFunction<'settings'>,
): ColumnDef<ImportJobListItem>[] {
  return [
    {
      accessorKey: 'status',
      meta: { mobile: 'status', label: t('dataImport.history.columns.status') },
      header: t('dataImport.history.columns.status'),
      cell: ({ row }) => <ImportStatusBadge job={row.original} />,
    },
    {
      accessorKey: 'file_name',
      meta: { mobile: 'title', label: t('dataImport.history.columns.fileName') },
      header: t('dataImport.history.columns.fileName'),
      cell: ({ row }) => <span className="font-medium">{row.original.file_name}</span>,
    },
    {
      accessorKey: 'entity_type',
      meta: { mobile: 'subtitle', label: t('dataImport.history.columns.entityType') },
      header: t('dataImport.history.columns.entityType'),
      cell: ({ row }) =>
        formatImportEntityTypeLabel(row.original.entity_type as ImplementedImportEntityType),
    },
    {
      accessorKey: 'source_system',
      meta: { label: t('dataImport.history.columns.source') },
      header: t('dataImport.history.columns.source'),
    },
    {
      id: 'totals',
      meta: { label: t('dataImport.history.columns.totals') },
      header: t('dataImport.history.columns.totals'),
      cell: ({ row }) => {
        const totals = row.original.totals
        return t('dataImport.history.totals', {
          create: formatNumber(totals.create),
          update: formatNumber(totals.update),
          skip: formatNumber(totals.skip),
          error: formatNumber(totals.error),
        })
      },
    },
    {
      accessorKey: 'created_by_name',
      meta: { label: t('dataImport.history.columns.createdBy') },
      header: t('dataImport.history.columns.createdBy'),
      cell: ({ row }) => row.original.created_by_name ?? t('dataImport.history.anonymousUser'),
    },
    {
      accessorKey: 'created_at',
      meta: { mobile: 'trailing', label: t('dataImport.history.columns.createdAt') },
      header: t('dataImport.history.columns.createdAt'),
      cell: ({ row }) => formatDateTime(row.original.created_at),
    },
  ]
}

function ImportStatusBadge(props: {
  job: ImportJobListItem
}) {
  const { t } = useTranslation('settings')
  const { job } = props
  if (isOpenItemSnapshotNotApplied(job)) {
    return (
      <span className="flex flex-col items-start gap-1">
        <StatusBadge status="PARTIAL" label={t('dataImport.history.notApplied')} />
        <span className="text-xs text-muted-foreground" data-testid="import-not-applied-reason">
          {t('dataImport.dryRun.snapshotBlocked.reason')}
        </span>
      </span>
    )
  }
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      <StatusBadge
        status={job.status}
        label={
          job.undo_open
            ? t('dataImport.history.partiallyUndone', { open: formatNumber(job.undo_open) })
            : undefined
        }
      />
      {job.is_current_snapshot ? (
        <StatusBadge status="ACTIVE" label={t('dataImport.history.currentSnapshot')} />
      ) : null}
    </span>
  )
}
