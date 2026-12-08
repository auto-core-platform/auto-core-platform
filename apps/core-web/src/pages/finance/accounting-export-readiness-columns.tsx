import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { type LegacyColumnDef as ColumnDef } from '@tanstack/react-table/legacy'
import type { AccountingExportReadinessDocument } from '@/api/useAccountingExportReadiness'
import { DataTableColumnHeader } from '@/components/data-table/data-table-column-header'
import { StatusBadge } from '@/components/status/StatusBadge'
import { formatCurrency, formatDateShort } from '@/lib/format'

const formatDate = (value: string) => formatDateShort(value, { timeZone: 'UTC' })

/** Columns of the readiness table: document, type, date, site, status and the blocker reasons. */
export function useReadinessColumns(): ColumnDef<AccountingExportReadinessDocument>[] {
  const { t } = useTranslation('finance')
  const missing = t('placeholders.missing', { ns: 'common' })

  return useMemo(
    () => [
      {
        accessorKey: 'number',
        header: ({ column }) => <DataTableColumnHeader column={column} title={t('columns.document')} />,
        meta: { mobile: 'title' },
        cell: ({ row }) => (
          <div className="font-medium">
            {row.original.number ?? t('shared.draftLabel', { id: row.original.id.slice(0, 8) })}
          </div>
        ),
      },
      {
        accessorKey: 'kind',
        header: ({ column }) => <DataTableColumnHeader column={column} title={t('columns.type')} />,
        meta: { mobile: 'subtitle' },
        cell: ({ row }) => <div>{t(`accountingExportReadiness.documentKind.${row.original.kind}`)}</div>,
      },
      {
        accessorKey: 'date',
        header: ({ column }) => <DataTableColumnHeader column={column} title={t('columns.date')} />,
        meta: { mobile: 'trailing' },
        cell: ({ row }) => <div>{formatDate(row.original.date)}</div>,
      },
      {
        id: 'site',
        accessorFn: (row) => row.site?.code ?? '',
        header: ({ column }) => <DataTableColumnHeader column={column} title={t('columns.site')} />,
        meta: { mobile: 'hidden' },
        cell: ({ row }) => <div>{row.original.site?.code ?? missing}</div>,
      },
      {
        id: 'party',
        accessorFn: (row) => row.partyName ?? '',
        header: ({ column }) => <DataTableColumnHeader column={column} title={t('accountingExportReadiness.partyColumn')} />,
        cell: ({ row }) => <div className="max-w-[240px] truncate">{row.original.partyName ?? missing}</div>,
      },
      {
        id: 'gross',
        accessorFn: (row) => Number(row.grossTotal ?? 0),
        header: ({ column }) => (
          <DataTableColumnHeader
            column={column}
            title={t('accountingExportReadiness.grossColumn')}
            className="justify-end"
          />
        ),
        cell: ({ row }) => (
          <div className="text-right tabular-nums">
            {row.original.grossTotal === null ? missing : formatCurrency(row.original.grossTotal)}
          </div>
        ),
      },
      {
        accessorKey: 'status',
        header: ({ column }) => <DataTableColumnHeader column={column} title={t('columns.status')} />,
        meta: { mobile: 'status' },
        cell: ({ row }) => <StatusBadge status={row.original.status} />,
      },
      {
        id: 'reasons',
        enableSorting: false,
        accessorFn: (row) => row.blockers.map((blocker) => blocker.code).join(' '),
        header: ({ column }) => <DataTableColumnHeader column={column} title={t('columns.reasons')} />,
        meta: { mobile: 'details' },
        cell: ({ row }) => (
          <div className="max-w-[360px] md:truncate">
            {row.original.blockers
              .map((blocker) => t(`accountingExportReadiness.blockers.${blocker.code}`))
              .join(', ') || missing}
          </div>
        ),
      },
    ],
    [t, missing],
  )
}
