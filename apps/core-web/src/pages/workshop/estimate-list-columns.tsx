import type { TFunction } from 'i18next'
import type { LegacyColumnDef as ColumnDef } from '@tanstack/react-table/legacy'

import { DataTableColumnHeader } from '@/components/data-table/data-table-column-header'
import { InfoHint } from '@/components/ui/info-hint'
import { StatusBadge } from '@/components/status/StatusBadge'
import { isEstimateFollowUpStatus, type EstimateListRow } from '@/features/actions/estimate-row-actions'
import { estimateStatusTone, estimateVersionStatusLabel } from '@/features/workshop/workshop-estimate-decision'
import { CustomerOtherPhones } from '@/components/customers/CustomerOtherPhones'
import { CustomerPhoneCell } from '@/components/customers/customer-contact-cells'
import { EstimateCustomerCell } from './EstimateCustomerCell'
import { EstimateDeviationCell } from './EstimateDeviationCell'
import { EstimateFollowUpCell, EstimateSentAtCell, EstimateTotalCell, EstimateValidUntilCell } from './estimate-list-cells'

const EMPTY_CELL = '—'

/** Columns of the estimates list; on a phone the shared list mode shows number, customer, status and total. */
export function createEstimateListColumns(
  t: TFunction<'workshop'>,
  options?: {
    hideStatusColumn?: boolean
    /** The "Abweichung" filter is on, so tablets keep that column. */
    showDeviationOnTablet?: boolean
    canFollowUp?: boolean
    onFollowUp?: (row: EstimateListRow) => void
  },
): ColumnDef<EstimateListRow>[] {
  const columns: ColumnDef<EstimateListRow>[] = [
    {
      accessorKey: 'estimate_number',
      meta: { rowLink: true, mobile: 'title', label: t('estimateList.columns.number') },
      header: ({ column }) => <DataTableColumnHeader column={column} title={t('estimateList.columns.number')} compact />,
      cell: ({ row }) => (
        // 44 px high, so the row link around it is a full tap target.
        <span className="flex items-center gap-1 font-medium whitespace-nowrap md:min-h-11">
          {row.original.estimate_number}{' '}
          <span className="text-muted-foreground">{t('estimateList.version', { version: row.original.version })}</span>
        </span>
      ),
    },
    {
      accessorKey: 'customer_name',
      meta: { mobile: 'subtitle', label: t('estimateList.columns.customer') },
      header: ({ column }) => <DataTableColumnHeader column={column} title={t('estimateList.columns.customer')} compact />,
      cell: ({ row, table }) => (
        <EstimateCustomerCell row={row.original} showPhone={table.getColumn('customer_phone')?.getIsVisible() !== false} />
      ),
    },
    {
      id: 'customer_phone',
      // An empty string hides the empty "Telefon" line in the phone list.
      accessorFn: (row) => row.customer_phone ?? '',
      enableSorting: false,
      meta: { mobile: 'additional', listOnly: true, label: t('estimateList.columns.phone') },
      header: t('estimateList.columns.phone'),
      cell: ({ row }) => (
        <div className="flex items-center gap-1">
          <CustomerPhoneCell
            phone={row.original.customer_phone}
            phoneConsentAllowed={row.original.phone_consent_allowed}
            showNoCallBadge={row.original.phone_contact === 'BLOCKED'}
            emDash={EMPTY_CELL}
          />
          <CustomerOtherPhones phones={row.original.further_phones} shown={[row.original.customer_phone]} callable={false} />
        </div>
      ),
    },
    {
      accessorKey: 'status',
      meta: { mobile: 'status', label: t('estimateList.columns.status') },
      header: ({ column }) => <DataTableColumnHeader column={column} title={t('estimateList.columns.status')} compact />,
      cell: ({ row }) => (
        <StatusBadge status={estimateStatusTone(row.original.status)} label={estimateVersionStatusLabel(row.original.status)} />
      ),
    },
    {
      accessorKey: 'total_gross',
      meta: { mobile: 'trailing', numeric: true, label: t('estimateList.columns.total') },
      header: ({ column }) => <DataTableColumnHeader column={column} title={t('estimateList.columns.total')} compact />,
      cell: ({ row }) => <EstimateTotalCell row={row.original} />,
    },
    {
      id: 'followUp',
      // An empty string hides the empty "Nachfassen" line of a draft in the phone list (AUT-2534).
      accessorFn: (row) => (isEstimateFollowUpStatus(row.status) ? row.version_id : ''),
      enableSorting: false,
      meta: { mobile: 'additional', label: t('estimateList.columns.followUp') },
      header: () => (
        <span className="inline-flex items-center gap-1">
          {t('estimateList.columns.followUp')}
          <InfoHint label={t('estimateList.followUpPurposeHintLabel')}>{t('estimateList.followUpPurposeHint')}</InfoHint>
        </span>
      ),
      cell: ({ row }) => (
        <EstimateFollowUpCell
          row={row.original}
          canFollowUp={options?.canFollowUp === true}
          onFollowUp={options?.onFollowUp ?? (() => undefined)}
        />
      ),
    },
    {
      id: 'current_total_gross',
      // The phone list drops a field whose value is '', so a changed sent row needs one (AUT-3878).
      accessorFn: (row) => row.current_total_gross ?? (row.changed_since_send ? 'changed' : ''),
      enableSorting: false,
      meta: {
        mobile: 'additional',
        numeric: true,
        hideOnTablet: !options?.showDeviationOnTablet,
        label: t('estimateList.columns.deviation'),
      },
      header: ({ column }) => <DataTableColumnHeader column={column} title={t('estimateList.columns.deviation')} />,
      cell: ({ row }) => <EstimateDeviationCell row={row.original} />,
    },
    {
      accessorKey: 'valid_until',
      meta: {
        mobile: options?.hideStatusColumn ? 'status' : 'details',
        hideOnTablet: true,
        label: t('estimateList.columns.validUntil'),
      },
      header: ({ column }) => <DataTableColumnHeader column={column} title={t('estimateList.columns.validUntil')} />,
      cell: ({ row }) => <EstimateValidUntilCell row={row.original} />,
    },
    {
      accessorKey: 'vehicle_plate',
      meta: { hideOnTablet: true, label: t('estimateList.columns.plate') },
      header: ({ column }) => <DataTableColumnHeader column={column} title={t('estimateList.columns.plate')} />,
      cell: ({ row }) => row.original.vehicle_plate ?? EMPTY_CELL,
    },
    {
      accessorKey: 'order_number',
      meta: { hideBelow2xl: true, hideOnTablet: true, label: t('estimateList.columns.order') },
      header: ({ column }) => <DataTableColumnHeader column={column} title={t('estimateList.columns.order')} />,
    },
    {
      accessorKey: 'sent_at',
      meta: { hideBelow2xl: true, hideOnTablet: true, label: t('estimateList.columns.sentAt') },
      header: ({ column }) => <DataTableColumnHeader column={column} title={t('estimateList.columns.sentAt')} />,
      cell: ({ row }) => <EstimateSentAtCell row={row.original} />,
    },
  ]
  return options?.hideStatusColumn
    ? columns.filter((column) => (column as { accessorKey?: string }).accessorKey !== 'status')
    : columns
}
