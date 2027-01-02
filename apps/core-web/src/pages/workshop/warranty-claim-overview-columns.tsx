import type { LegacyColumnDef as ColumnDef } from '@tanstack/react-table/legacy'
import type { TFunction } from 'i18next'
import type { WarrantyClaimOverviewRow } from '@/api/warranty-claim-overview'
import { StatusBadge } from '@/components/status/StatusBadge'
import {
  claimAgeDays,
  isFollowUpOverdue,
  isSubmitByOverdue,
} from '@/features/workshop/warranty-claims/warranty-claim-deadlines'
import { formatEur, warrantyClaimTypeLabel } from '@/features/workshop/warranty-claims/warranty-claim-form'
import { formatDate } from '@/lib/format'

const EMPTY_CELL = '–'

function DeadlineCell({ day, overdue, overdueLabel }: { day: string | null; overdue: boolean; overdueLabel: string }) {
  if (!day) return <>{EMPTY_CELL}</>
  return (
    <span className="inline-flex flex-wrap items-center gap-1 whitespace-nowrap">
      {formatDate(day)}
      {overdue ? <span className="font-semibold text-destructive">{overdueLabel}</span> : null}
    </span>
  )
}

/** The API sorts by the next deadline, so no column sorts on its own. */
export function createWarrantyClaimOverviewColumns(
  t: TFunction<'workshop'>,
  options: { today: string; showSite: boolean },
): ColumnDef<WarrantyClaimOverviewRow>[] {
  const overdueLabel = t('warrantyOverview.overdue')
  const columns: ColumnDef<WarrantyClaimOverviewRow>[] = [
    {
      accessorKey: 'orderNumber',
      enableSorting: false,
      meta: { rowLink: true, mobile: 'title', label: t('warrantyOverview.columns.order') },
      header: t('warrantyOverview.columns.order'),
      cell: ({ row }) => <span className="flex items-center font-medium md:min-h-11">{row.original.orderNumber}</span>,
    },
    {
      id: 'vehicle',
      accessorFn: (row) => [row.vehicleName, row.vehiclePlate].filter(Boolean).join(' · '),
      enableSorting: false,
      meta: { mobile: 'subtitle', label: t('warrantyOverview.columns.vehicle') },
      header: t('warrantyOverview.columns.vehicle'),
    },
    {
      accessorKey: 'status',
      enableSorting: false,
      meta: { mobile: 'status', label: t('warrantyOverview.columns.status') },
      header: t('warrantyOverview.columns.status'),
      cell: ({ row }) => (
        <StatusBadge status={row.original.status} label={t(`warranty.statusFilter.${row.original.status}`)} />
      ),
    },
    {
      accessorKey: 'claimedAmountNet',
      enableSorting: false,
      meta: { mobile: 'trailing', numeric: true, label: t('warrantyOverview.columns.amount') },
      header: t('warrantyOverview.columns.amount'),
      cell: ({ row }) => formatEur(row.original.claimedAmountNet),
    },
    {
      id: 'type',
      accessorFn: (row) => warrantyClaimTypeLabel(row.type),
      enableSorting: false,
      meta: { mobile: 'additional', hideOnTablet: true, label: t('warrantyOverview.columns.type') },
      header: t('warrantyOverview.columns.type'),
    },
    {
      id: 'submitByDate',
      // An empty string hides the empty line in the phone list.
      accessorFn: (row) => row.submitByDate ?? '',
      enableSorting: false,
      meta: { mobile: 'additional', label: t('warrantyOverview.columns.submitBy') },
      header: t('warrantyOverview.columns.submitBy'),
      cell: ({ row }) => (
        <DeadlineCell
          day={row.original.submitByDate}
          overdue={isSubmitByOverdue(row.original, options.today)}
          overdueLabel={overdueLabel}
        />
      ),
    },
    {
      id: 'followUpDate',
      accessorFn: (row) => row.followUpDate ?? '',
      enableSorting: false,
      meta: { mobile: 'additional', label: t('warrantyOverview.columns.followUp') },
      header: t('warrantyOverview.columns.followUp'),
      cell: ({ row }) => (
        <DeadlineCell
          day={row.original.followUpDate}
          overdue={isFollowUpOverdue(row.original, options.today)}
          overdueLabel={overdueLabel}
        />
      ),
    },
    {
      id: 'age',
      accessorFn: (row) => t('warrantyOverview.ageDays', { count: claimAgeDays(row.createdAt, options.today) }),
      enableSorting: false,
      meta: { mobile: 'additional', label: t('warrantyOverview.columns.age') },
      header: t('warrantyOverview.columns.age'),
    },
  ]
  if (options.showSite) {
    columns.push({
      accessorKey: 'siteName',
      enableSorting: false,
      meta: { mobile: 'additional', label: t('warrantyOverview.columns.site') },
      header: t('warrantyOverview.columns.site'),
    })
  }
  return columns
}
