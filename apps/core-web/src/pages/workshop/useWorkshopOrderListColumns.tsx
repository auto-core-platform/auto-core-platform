import { useMemo } from 'react'
import type { TFunction } from 'i18next'
import type { LegacyColumnDef as ColumnDef } from '@tanstack/react-table/legacy'

import { Badge } from '@/components/ui/badge'
import { DataTableColumnHeader } from '@/components/data-table/data-table-column-header'
import { DataTablePendingIcon, InteractionErrorMarker, isDataTablePendingRow } from '@/components/data-table/data-table-states'
import { EstimateStateBadge, useEstimateStateText } from '@/components/workshop/EstimateStateBadge'
import { StatusBadge } from '@/components/status/StatusBadge'
import type { WorkshopOrderListPendingRow } from '@/components/workshop/workshop-order-intake-create'
import { formatCurrency, formatDateTime } from '@/lib/format'
import { isWorkshopOrderOverdue } from './workshop-order-list-fields'
import type { WorkshopOrderListRow } from '@/features/actions/work-order-row-actions'

export type PendingColumnActions = {
  onDismissPending: (localId: string) => void
  onRetryPending: (row: WorkshopOrderListPendingRow) => void
  onOpenOrder: (orderId: string) => void
}

export function useWorkshopOrderListColumns(
  t: TFunction<'workshop'>,
  tCommon: TFunction<'common'>,
  pendingActions: PendingColumnActions,
  mechanicNameById: ReadonlyMap<string, string> | null,
): ColumnDef<WorkshopOrderListRow>[] {
  const estimateText = useEstimateStateText()
  return useMemo(
    () => [
      {
        accessorKey: 'orderNo',
        meta: { rowLink: true, mobile: 'trailing', label: t('orders.list.columns.orderNo') },
        header: ({ column }) => (
          <DataTableColumnHeader column={column} title={t('orders.list.columns.orderNo')} />
        ),
        cell: ({ row }) =>
          isDataTablePendingRow(row.original) ? (
            <DataTablePendingIcon label={tCommon('dataTable.loading.pendingRow')} />
          ) : (
            row.original.orderNo
          ),
      },
      {
        accessorKey: 'plate',
        meta: { mobile: 'subtitle', label: t('orders.list.columns.plate') },
        header: ({ column }) => (
          <DataTableColumnHeader column={column} title={t('orders.list.columns.plate')} />
        ),
        enableSorting: false,
        cell: ({ row }) =>
          isDataTablePendingRow(row.original) ? null : (
            <span className="font-medium">{row.original.plate || '–'}</span>
          ),
      },
      {
        accessorKey: 'customer',
        meta: { mobile: 'title', label: t('orders.list.columns.customer') },
        header: ({ column }) => (
          <DataTableColumnHeader column={column} title={t('orders.list.columns.customer')} />
        ),
        cell: ({ row }) => {
          const pending = row.original as WorkshopOrderListPendingRow
          const failure = isDataTablePendingRow(pending) ? pending.pendingFailure : undefined
          if (!failure) return pending.customer
          const { conflict } = failure
          return (
            <div className="space-y-2">
              <div>{pending.customer}</div>
              <InteractionErrorMarker
                message={failure.message}
                // A conflict means the vehicle already has a live order, so re-sending would fail the same way.
                onRetry={conflict ? undefined : () => pendingActions.onRetryPending(pending)}
                action={
                  conflict
                    ? {
                        label: conflict.orderNumber
                          ? t('orderIntake.openOrderNumber', { orderNumber: conflict.orderNumber })
                          : t('orderIntake.openExistingOrder'),
                        onClick: () => pendingActions.onOpenOrder(conflict.orderId),
                      }
                    : undefined
                }
                onDismiss={() => pendingActions.onDismissPending(pending.id)}
              />
            </div>
          )
        },
      },
      {
        accessorKey: 'vehicle',
        meta: { mobile: 'additional', label: t('orders.list.columns.vehicle') },
        header: ({ column }) => (
          <DataTableColumnHeader column={column} title={t('orders.list.columns.vehicle')} />
        ),
      },
      {
        accessorKey: 'estimate_state',
        meta: {
          mobile: 'details',
          label: estimateText.columnTitle,
          filter: { type: 'faceted', title: estimateText.filterTitle, options: estimateText.options },
        },
        header: ({ column }) => <DataTableColumnHeader column={column} title={estimateText.columnTitle} />,
        enableSorting: false,
        cell: ({ row }) =>
          isDataTablePendingRow(row.original) ? null : (
            <EstimateStateBadge state={row.original.estimateState} orderId={row.original.id} short />
          ),
      },
      {
        accessorKey: 'scheduledStartAt',
        meta: { mobile: 'additional', label: t('orders.list.columns.scheduled') },
        header: ({ column }) => (
          <DataTableColumnHeader column={column} title={t('orders.list.columns.scheduled')} />
        ),
        enableSorting: false,
        cell: ({ row }) => {
          const order = row.original
          if (isDataTablePendingRow(order) || !order.scheduledStartAt) return '–'
          return (
            <span className="flex flex-wrap items-center gap-2">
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
              meta: { mobile: 'additional', label: t('orders.list.columns.mechanic') },
              header: ({ column }) => (
                <DataTableColumnHeader column={column} title={t('orders.list.columns.mechanic')} />
              ),
              enableSorting: false,
              cell: ({ getValue }) => getValue<string>() || '–',
            } satisfies ColumnDef<WorkshopOrderListRow>,
          ]
        : []),
      {
        accessorKey: 'openedAt',
        meta: { defaultHidden: true, label: t('orders.list.columns.opened') },
        header: ({ column }) => (
          <DataTableColumnHeader column={column} title={t('orders.list.columns.opened')} />
        ),
        cell: ({ row }) =>
          isDataTablePendingRow(row.original) ? null : (
            <span className="text-muted-foreground">{row.original.openedAt}</span>
          ),
      },
      {
        accessorKey: 'status',
        meta: { mobile: 'status', label: t('orders.list.columns.status') },
        header: ({ column }) => (
          <DataTableColumnHeader column={column} title={t('orders.list.columns.status')} />
        ),
        cell: ({ row }) =>
          isDataTablePendingRow(row.original) ? null : (
            <div className="flex flex-wrap items-center gap-1">
              <StatusBadge status={row.original.status} />
              {(row.original.waitingStates ?? []).map((state) => (
                <StatusBadge key={state} status={state} />
              ))}
            </div>
          ),
      },
      {
        accessorKey: 'total',
        meta: { defaultHidden: true, label: t('orders.list.columns.total') },
        header: ({ column }) => (
          <DataTableColumnHeader column={column} title={t('orders.list.columns.total')} />
        ),
        enableSorting: false,
        cell: ({ row }) =>
          isDataTablePendingRow(row.original) || row.original.total == null ? '–' : formatCurrency(row.original.total),
      },
    ],
    [pendingActions, t, tCommon, estimateText, mechanicNameById],
  )
}
