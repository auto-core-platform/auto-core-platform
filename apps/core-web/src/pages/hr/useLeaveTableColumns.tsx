import { useMemo } from 'react'
import type { TFunction } from 'i18next'
import type { LegacyColumnDef as ColumnDef } from '@tanstack/react-table/legacy'

import type { LeaveRequest } from '@/api/hr'
import { DataTableColumnHeader } from '@/components/data-table/data-table-column-header'
import { LeaveMinutesSummary } from '@/components/hr/LeaveMinutesSummary'
import { LeaveRowActions, type LeaveRowAction } from '@/components/hr/LeaveRowActions'
import { deductsLeave, leaveTypeLabelKey } from '@/components/hr/leave-type'
import { LeaveStatusBadge } from '@/components/hr/LeaveStatusBadge'
import { formatIsoDateOnly } from '@/lib/format'
import { i18n } from '@/lib/i18n'

/** Columns of "Mein Urlaub", including the visible "…" row menu next to the context menu. */
export function useLeaveTableColumns(
  t: TFunction<'hr'>,
  getRowActions: (row: LeaveRequest) => LeaveRowAction[],
  avgMinutesPerWorkday: number,
): ColumnDef<LeaveRequest>[] {
  return useMemo(
    () => [
      {
        accessorKey: 'startOn',
        meta: { mobile: 'title' },
        header: ({ column }) => <DataTableColumnHeader column={column} title={t('leave.columns.dateRange')} />,
        cell: ({ row }) =>
          `${formatIsoDateOnly(row.original.startOn)} – ${formatIsoDateOnly(row.original.endOn)}`,
      },
      {
        accessorKey: 'leaveType',
        header: ({ column }) => <DataTableColumnHeader column={column} title={t('leave.columns.type')} />,
        cell: ({ row }) => t(leaveTypeLabelKey(row.original.leaveType)),
      },
      {
        accessorKey: 'minutesCharged',
        meta: { mobile: 'subtitle' },
        header: ({ column }) => <DataTableColumnHeader column={column} title={t('leave.columns.chargedDays')} />,
        cell: ({ row }) => (
          deductsLeave(row.original.leaveType) ? (
            <LeaveMinutesSummary minutes={row.original.minutesCharged ?? 0} avgMinutesPerWorkday={avgMinutesPerWorkday} />
          ) : (
            i18n.t('common:placeholders.missing')
          )
        ),
      },
      {
        accessorKey: 'status',
        meta: { mobile: 'status' },
        header: ({ column }) => <DataTableColumnHeader column={column} title={t('leave.columns.status')} />,
        cell: ({ row }) => <LeaveStatusBadge status={row.original.status} />,
      },
      {
        id: 'note',
        accessorFn: (row) => row.note ?? '',
        meta: { mobile: 'additional' },
        header: ({ column }) => <DataTableColumnHeader column={column} title={t('leave.columns.note')} />,
        cell: ({ row }) => row.original.note || i18n.t('common:placeholders.missing'),
      },
      {
        id: 'actions',
        enableSorting: false,
        meta: { mobile: 'hidden' },
        header: () => <span className='sr-only'>{t('leave.columns.actions')}</span>,
        cell: ({ row }) => <LeaveRowActions actions={getRowActions(row.original)} label={t('leave.columns.actions')} />,
      },
    ],
    [avgMinutesPerWorkday, getRowActions, t],
  )
}
