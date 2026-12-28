import { useMemo } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import type { LegacyColumnDef as ColumnDef } from '@tanstack/react-table/legacy'
import { InfoHint } from '@/components/ui/info-hint'
import { DataTableColumnHeader } from '@/components/data-table/data-table-column-header'
import { ExpiredAwareDate, RemainingDaysCell } from '@/components/status/RemainingDaysCell'
import { CustomerEmailCell, CustomerNameLink } from '@/components/customers/customer-contact-cells'
import { CustomerContactHintBadges } from '@/components/customers/CustomerContactHintBadges'
import type { DueRow } from './gewaehrleistung-due-rows'
import { buildFollowUpColumns } from './gewaehrleistung-follow-up'
import { GewaehrleistungPhoneCell, type ReleasedCalls } from './gewaehrleistung-phone'

/** Voluntary dealer guarantee, kept apart from the legal Gewährleistung columns: end date, duration without handover, or none. */
function GarantieCell({ row }: { row: DueRow }) {
  const { t } = useTranslation('vehicles')
  if (!row.garantieMonths) return <>{t('gewaehrleistungDue.columns.garantieNone')}</>
  if (!row.garantieEnds) return <>{t('gewaehrleistungDue.columns.garantieMonths', { count: row.garantieMonths })}</>
  return <>{t('gewaehrleistungDue.columns.garantieUntil', { date: row.garantieEndsLabel })}</>
}

/** Columns of the warranty-due table: the dates of the case, with the follow-up stand and button right after the customer, so they are visible without scrolling sideways. */
export function useDueColumns(
  canFollowUp: boolean,
  onFollowUp: (row: DueRow) => void,
  calls: { released: ReleasedCalls; onChooseReason: (row: DueRow) => void },
  showSite = false,
): ColumnDef<DueRow>[] {
  const { released, onChooseReason } = calls
  const { t } = useTranslation('vehicles')
  const emDash = t('shared.emDash')
  return useMemo(
    () => [
    {
      accessorKey: 'vehicle',
      meta: { rowLink: true, mobile: 'title' },
      header: ({ column }) => <DataTableColumnHeader column={column} title={t('gewaehrleistungDue.columns.vehicle')} />,
      cell: ({ row }) => (
        <div className="min-w-0">
          <div className="font-semibold">{row.original.vehicle}</div>
          <div className="text-xs text-muted-foreground">{row.original.vehicleDetail}</div>
        </div>
      ),
    },
    {
      accessorKey: 'customer',
      meta: { mobile: 'subtitle' },
      header: ({ column }) => <DataTableColumnHeader column={column} title={t('gewaehrleistungDue.columns.customer')} />,
      cell: ({ row }) => (
        <div className="space-y-1">
          <CustomerNameLink customerId={row.original.customerId} name={row.original.customer} />
          <CustomerContactHintBadges hint={row.original.customerHint} />
        </div>
      ),
    },
    ...(showSite
      ? [
          {
            accessorKey: 'siteName',
            meta: { mobile: 'additional' as const },
            header: ({ column }) => <DataTableColumnHeader column={column} title={t('gewaehrleistungDue.columns.site')} />,
            cell: ({ row }) => row.original.siteName || emDash,
          } satisfies ColumnDef<DueRow>,
        ]
      : []),
    ...buildFollowUpColumns<DueRow>({ t, canFollowUp, onFollowUp }),
    {
      accessorKey: 'phone',
      meta: { mobile: 'additional' },
      header: ({ column }) => <DataTableColumnHeader column={column} title={t('gewaehrleistungDue.columns.phone')} />,
      cell: ({ row }) => (
        <GewaehrleistungPhoneCell
          row={row.original}
          reason={released[row.original.id]}
          canChooseReason={canFollowUp}
          onChooseReason={onChooseReason}
          emDash={emDash}
        />
      ),
    },
    {
      accessorKey: 'email',
      meta: { mobile: 'additional' },
      header: ({ column }) => <DataTableColumnHeader column={column} title={t('gewaehrleistungDue.columns.email')} />,
      cell: ({ row }) => (
        <CustomerEmailCell
          email={row.original.email || null}
          linked={!row.original.customerHint?.do_not_contact}
          emDash={emDash}
        />
      ),
    },
    {
      accessorKey: 'saleNumber',
      meta: { mobile: 'additional' },
      header: ({ column }) => <DataTableColumnHeader column={column} title={t('gewaehrleistungDue.columns.saleNumber')} />,
      cell: ({ row }) =>
        row.original.saleNumber ? (
          <Link
            to={`/vehicle-stock/sales/${row.original.id}`}
            className="inline-flex min-h-11 items-center font-medium underline-offset-4 hover:underline"
          >
            {row.original.saleNumber}
          </Link>
        ) : (
          emDash
        ),
    },
    {
      accessorKey: 'handedOver',
      meta: { mobile: 'hidden' },
      header: ({ column }) => <DataTableColumnHeader column={column} title={t('gewaehrleistungDue.columns.handover')} />,
      cell: ({ row }) => row.original.handedOverLabel,
    },
    {
      accessorKey: 'warrantyEnds',
      meta: { mobile: 'details' },
      header: ({ column }) => (
        <div className="flex items-center gap-1">
          <DataTableColumnHeader column={column} title={t('gewaehrleistungDue.columns.warrantyEnds')} />
          <InfoHint label={t('gewaehrleistungDue.warrantyEndsInfoAria')}>{t('gewaehrleistungDue.warrantyEndsInfo')}</InfoHint>
        </div>
      ),
      cell: ({ row }) => row.original.warrantyEndsLabel,
    },
    {
      id: 'remaining',
      meta: { mobile: 'status' },
      enableSorting: false,
      header: () => t('gewaehrleistungDue.columns.remaining'),
      cell: ({ row }) => <RemainingDaysCell endsOn={row.original.warrantyEnds} />,
    },
    {
      accessorKey: 'garantieSortKey',
      meta: { mobile: 'additional' },
      header: ({ column }) => <DataTableColumnHeader column={column} title={t('gewaehrleistungDue.columns.garantie')} />,
      cell: ({ row }) => <GarantieCell row={row.original} />,
    },
    {
      accessorKey: 'presumptionEnds',
      meta: { mobile: 'trailing' },
      header: ({ column }) => (
        <div className="flex items-center gap-1">
          <DataTableColumnHeader column={column} title={t('gewaehrleistungDue.columns.presumptionEnds')} />
          <InfoHint label={t('gewaehrleistungDue.presumptionEndsInfoAria')}>
            {t('gewaehrleistungDue.presumptionEndsInfo')}
          </InfoHint>
        </div>
      ),
      cell: ({ row }) =>
        row.original.presumptionEnds ? (
          <ExpiredAwareDate endsOn={row.original.presumptionEnds} label={row.original.presumptionEndsLabel} />
        ) : (
          row.original.presumptionEndsLabel
        ),
    },
    ],
    [t, emDash, canFollowUp, onFollowUp, released, onChooseReason, showSite],
  )
}
