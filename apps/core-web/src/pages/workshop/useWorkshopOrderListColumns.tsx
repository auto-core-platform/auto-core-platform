import { useMemo } from 'react'
import type { TFunction } from 'i18next'
import type { LegacyColumnDef as ColumnDef } from '@tanstack/react-table/legacy'

import { Badge } from '@/components/ui/badge'
import { DataTableColumnHeader } from '@/components/data-table/data-table-column-header'
import { DataTablePendingIcon, isDataTablePendingRow } from '@/components/data-table/data-table-states'
import { EstimateStateBadge, useEstimateStateText } from '@/components/workshop/EstimateStateBadge'
import { StatusBadge } from '@/components/status/StatusBadge'
import { useIsMobile } from '@/hooks/use-mobile'
import { formatCurrency, formatDateTime } from '@/lib/format'
import { NO_MECHANIC_FILTER_VALUE } from '@/api/workshop-order-filters'
import { ResponsibleEmployeeText } from '@/components/employees/ResponsibleEmployeePicker'
import { isWorkshopOrderOverdue, isWorkshopPickupOverdue } from './workshop-order-list-fields'
import { WorkshopOrderBlockerCell } from './WorkshopOrderBlockerCell'
import type { WorkshopOrderListRow } from '@/features/actions/work-order-row-actions'
import type { ServiceAdvisorOption } from './use-service-advisor-options'

const NO_ADVISOR_OPTIONS: ServiceAdvisorOption[] = []

/** The order number with its key tag (AUT-4041), marked while the order has an open safety defect (AUT-3197). */
function OrderNumberCell({ row, t }: { row: WorkshopOrderListRow; t: TFunction<'workshop'> }) {
  const safetyDefects = row.safetyDefectCount ?? 0
  if (safetyDefects === 0 && !row.keyTag) return row.orderNo
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      {row.orderNo}
      {row.keyTag ? <Badge variant="outline">{t('orders.list.keyTag', { keyTag: row.keyTag })}</Badge> : null}
      {safetyDefects > 0 ? <Badge variant="destructive">{t('safetyDefect.badge')}</Badge> : null}
    </span>
  )
}

/** Every mechanic by name, then "without mechanic" (AUT-4025). */
function mechanicFilterOptions(t: TFunction<'workshop'>, mechanicNameById: ReadonlyMap<string, string>) {
  return [
    ...[...mechanicNameById]
      .map(([value, label]) => ({ value, label }))
      .sort((a, b) => a.label.localeCompare(b.label)),
    { value: NO_MECHANIC_FILTER_VALUE, label: t('orders.list.noMechanic') },
  ]
}

/** The plate; on a phone card the vehicle follows it in the same line, so two cards fit on the screen (AUT-4033). */
function PlateCell({ plate, vehicle }: { plate?: string | null; vehicle?: string | null }) {
  return (
    <>
      <span className="font-medium">{plate || '–'}</span>
      {vehicle ? <span> · {vehicle}</span> : null}
    </>
  )
}

export function useWorkshopOrderListColumns(
  t: TFunction<'workshop'>,
  tCommon: TFunction<'common'>,
  mechanicNameById: ReadonlyMap<string, string> | null,
  advisorOptions: ServiceAdvisorOption[] = NO_ADVISOR_OPTIONS,
): ColumnDef<WorkshopOrderListRow>[] {
  const estimateText = useEstimateStateText()
  const isMobile = useIsMobile()
  return useMemo(
    () => [
      {
        accessorKey: 'orderNo',
        meta: { rowLink: true, mobile: 'trailing', label: t('orders.list.columns.orderNo') },
        header: ({ column }) => (
          <DataTableColumnHeader column={column} title={t('orders.list.columns.orderNo')} compact="wide" />
        ),
        cell: ({ row }) =>
          isDataTablePendingRow(row.original) ? (
            <DataTablePendingIcon label={tCommon('dataTable.loading.pendingRow')} />
          ) : (
            <OrderNumberCell row={row.original} t={t} />
          ),
      },
      {
        accessorKey: 'plate',
        meta: { mobile: 'subtitle', label: t('orders.list.columns.plate') },
        header: ({ column }) => (
          <DataTableColumnHeader column={column} title={t('orders.list.columns.plate')} compact="wide" />
        ),
        cell: ({ row }) =>
          isDataTablePendingRow(row.original) ? null : (
            <PlateCell plate={row.original.plate} vehicle={isMobile ? row.original.vehicle : undefined} />
          ),
      },
      {
        accessorKey: 'status',
        meta: { mobile: 'status', label: t('orders.list.columns.status') },
        header: ({ column }) => (
          <DataTableColumnHeader column={column} title={t('orders.list.columns.status')} compact="wide" />
        ),
        cell: ({ row }) =>
          isDataTablePendingRow(row.original) ? null : (
            <div className="flex flex-wrap items-center gap-1 max-md:flex-col max-md:items-end lg:flex-nowrap">
              <StatusBadge status={row.original.status} />
              {(row.original.waitingStates ?? []).map((state) => (
                <StatusBadge key={state} status={state} />
              ))}
              {row.original.warrantyApprovalExpired ? (
                <Badge variant="destructive">{t('orders.list.approvalExpired')}</Badge>
              ) : null}
            </div>
          ),
      },
      {
        accessorKey: 'scheduledStartAt',
        meta: { mobile: 'additional', label: t('orders.list.columns.scheduled') },
        header: ({ column }) => (
          <DataTableColumnHeader column={column} title={t('orders.list.columns.scheduled')} compact="wide" />
        ),
        cell: ({ row }) => {
          const order = row.original
          if (isDataTablePendingRow(order)) return '–'
          if (!order.scheduledStartAt) return <span className="text-muted-foreground">{t('orders.list.noAppointment')}</span>
          return (
            <span className="flex flex-wrap items-center gap-2 lg:flex-nowrap">
              <span>{formatDateTime(order.scheduledStartAt)}</span>
              {isWorkshopOrderOverdue(order) ? (
                <Badge variant="destructive">{t('orders.list.overdue')}</Badge>
              ) : null}
            </span>
          )
        },
      },
      ...(mechanicNameById
        ? [
            {
              id: 'mechanicId',
              accessorFn: (row: WorkshopOrderListRow) =>
                (row.mechanicId ? mechanicNameById.get(row.mechanicId) : undefined) ?? '',
              meta: {
                mobile: 'additional',
                label: t('orders.list.columns.mechanic'),
                filter: {
                  type: 'faceted',
                  title: t('orders.list.columns.mechanic'),
                  options: mechanicFilterOptions(t, mechanicNameById),
                },
              },
              header: ({ column }) => (
                <DataTableColumnHeader column={column} title={t('orders.list.columns.mechanic')} compact="wide" />
              ),
              cell: ({ getValue }) => getValue<string>() || '–',
            } satisfies ColumnDef<WorkshopOrderListRow>,
          ]
        : []),
      {
        // AUT-4906: the filter is there for everybody; the column is switched on by those who need it.
        id: 'serviceAdvisorId',
        accessorFn: (row) => row.serviceAdvisorName ?? '',
        meta: {
          defaultHidden: true,
          mobile: 'additional',
          label: t('serviceAdvisor.label'),
          filter: { type: 'faceted', title: t('serviceAdvisor.label'), options: advisorOptions },
        },
        header: ({ column }) => <DataTableColumnHeader column={column} title={t('serviceAdvisor.label')} compact="wide" />,
        enableSorting: false,
        cell: ({ row: { original } }) => (
          <ResponsibleEmployeeText
            person={{ id: original.serviceAdvisorId, name: original.serviceAdvisorName, active: original.serviceAdvisorActive }}
            emptyText="–"
          />
        ),
      },
      {
        accessorKey: 'customer',
        meta: { mobile: 'title', label: t('orders.list.columns.customer') },
        header: ({ column }) => (
          <DataTableColumnHeader column={column} title={t('orders.list.columns.customer')} compact="wide" />
        ),
      },
      {
        accessorKey: 'vehicle',
        meta: { mobile: 'hidden', label: t('orders.list.columns.vehicle') },
        header: ({ column }) => (
          <DataTableColumnHeader column={column} title={t('orders.list.columns.vehicle')} compact="wide" />
        ),
      },
      {
        accessorKey: 'estimate_state',
        meta: {
          mobile: 'details',
          label: estimateText.columnTitle,
          filter: { type: 'faceted', title: estimateText.filterTitle, options: estimateText.options },
        },
        header: ({ column }) => <DataTableColumnHeader column={column} title={estimateText.columnTitle} compact="wide" />,
        enableSorting: false,
        cell: ({ row }) =>
          isDataTablePendingRow(row.original) ? null : (
            <EstimateStateBadge state={row.original.estimateState} orderId={row.original.id} short />
          ),
      },
      {
        accessorKey: 'openedAt',
        meta: { defaultHidden: true, label: t('orders.list.columns.opened') },
        header: ({ column }) => (
          <DataTableColumnHeader column={column} title={t('orders.list.columns.opened')} compact="wide" />
        ),
        cell: ({ row }) =>
          isDataTablePendingRow(row.original) ? null : (
            <span className="text-muted-foreground">{row.original.openedAt}</span>
          ),
      },
      {
        // The column id is the server's sort field: ascending lists the longest wait first (AUT-4022).
        id: 'blockerSince',
        // Not the duration itself: a reason without one must still show on the phone card.
        accessorFn: (row) => row.blocker?.kind ?? '',
        meta: { mobile: 'additional', mobileWide: true, label: t('orders.list.columns.reason') },
        header: ({ column }) => (
          <DataTableColumnHeader column={column} title={t('orders.list.columns.reason')} compact="wide" />
        ),
        cell: ({ row }) =>
          isDataTablePendingRow(row.original) || !row.original.blocker ? (
            '–'
          ) : (
            <WorkshopOrderBlockerCell blocker={row.original.blocker} t={t} />
          ),
      },
      {
        id: 'pickupPromisedAt',
        accessorFn: (row) => row.pickupPromisedAt ?? '',
        meta: { mobile: 'additional', label: t('orders.list.columns.pickup') },
        header: ({ column }) => (
          <DataTableColumnHeader column={column} title={t('orders.list.columns.pickup')} compact="wide" />
        ),
        enableSorting: false,
        cell: ({ row }) => {
          const order = row.original
          if (isDataTablePendingRow(order) || !order.pickupPromisedAt) return '–'
          return (
            <span className="flex flex-wrap items-center gap-2 lg:flex-nowrap">
              <span>{formatDateTime(order.pickupPromisedAt)}</span>
              {isWorkshopPickupOverdue(order) ? (
                <Badge variant="destructive">{t('orders.list.overdue')}</Badge>
              ) : null}
            </span>
          )
        },
      },
      {
        accessorKey: 'total',
        meta: { defaultHidden: true, label: t('orders.list.columns.total') },
        header: ({ column }) => (
          <DataTableColumnHeader column={column} title={t('orders.list.columns.total')} compact="wide" />
        ),
        enableSorting: false,
        cell: ({ row }) =>
          isDataTablePendingRow(row.original) || row.original.total == null ? '–' : formatCurrency(row.original.total),
      },
    ],
    [t, tCommon, estimateText, mechanicNameById, advisorOptions, isMobile],
  )
}
