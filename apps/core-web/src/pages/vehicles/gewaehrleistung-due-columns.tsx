import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import type { LegacyColumnDef as ColumnDef } from '@tanstack/react-table/legacy'
import { DataTableColumnHeader } from '@/components/data-table/data-table-column-header'
import type { DueRow } from './gewaehrleistung-due-rows'
import { buildFollowUpColumns } from './gewaehrleistung-follow-up'

/** Columns of the warranty-due table: the dates of the case, then its follow-up stand and the follow-up button. */
export function useDueColumns(canFollowUp: boolean, onFollowUp: (row: DueRow) => void): ColumnDef<DueRow>[] {
  const { t } = useTranslation('vehicles')
  return useMemo(
    () => [
    {
      accessorKey: 'vehicle',
      meta: { rowLink: true, mobile: 'title' },
      header: ({ column }) => <DataTableColumnHeader column={column} title={t('gewaehrleistungDue.columns.vehicle')} />,
    },
    {
      accessorKey: 'customer',
      meta: { mobile: 'subtitle' },
      header: ({ column }) => <DataTableColumnHeader column={column} title={t('gewaehrleistungDue.columns.customer')} />,
    },
    {
      accessorKey: 'handedOver',
      header: ({ column }) => <DataTableColumnHeader column={column} title={t('gewaehrleistungDue.columns.handover')} />,
      cell: ({ row }) => row.original.handedOverLabel,
    },
    {
      accessorKey: 'warrantyEnds',
      header: ({ column }) => <DataTableColumnHeader column={column} title={t('gewaehrleistungDue.columns.warrantyEnds')} />,
      cell: ({ row }) => row.original.warrantyEndsLabel,
    },
    {
      accessorKey: 'presumptionEnds',
      header: ({ column }) => (
        <DataTableColumnHeader column={column} title={t('gewaehrleistungDue.columns.presumptionEnds')} />
      ),
      cell: ({ row }) => row.original.presumptionEndsLabel,
    },
    ...buildFollowUpColumns<DueRow>({ t, canFollowUp, onFollowUp }),
    ],
    [t, canFollowUp, onFollowUp],
  )
}
