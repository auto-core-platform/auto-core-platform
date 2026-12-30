import type { ReactNode } from 'react'
import type { TFunction } from 'i18next'
import type { LegacyColumnDef as ColumnDef } from '@tanstack/react-table/legacy'

import { DataTableColumnHeader } from '@/components/data-table/data-table-column-header'
import { StatusBadge } from '@/components/status/StatusBadge'
import type { TyreSet } from '@/api/tyre-storage'
import { formatTyreSetStatusLabel } from '@/lib/i18n/enum-labels'
import { formatIsoDateOnly } from '@/lib/format'

import type { TyreStorageListViewMode } from './tyre-storage-list-constants'
import { formatTyreSetRackAndBin } from './tyre-storage-list-model'

type ColumnOptions = {
  t: TFunction<'inventory'>
  emDash: string
  viewMode: TyreStorageListViewMode
  /** Tablet: plate, customer and bin lead the table, so they need no sideways scroll (AUT-4174). */
  tablet?: boolean
  /** "Gebühr verrechnen" per row; only the "Gebühr offen" list passes it. */
  feeCell?: (tyreSet: TyreSet) => ReactNode
}

function dueContactColumns(options: ColumnOptions): ColumnDef<TyreSet>[] {
  const { t, emDash } = options
  return [
    {
      accessorKey: 'customerPhone',
      enableSorting: false,
      header: ({ column }) => (
        <DataTableColumnHeader column={column} title={t('tyreStorage.list.columns.phone')} />
      ),
      cell: ({ row }) => row.original.customerPhone ?? emDash,
    },
    {
      accessorKey: 'customerEmail',
      enableSorting: false,
      header: ({ column }) => (
        <DataTableColumnHeader column={column} title={t('tyreStorage.list.columns.email')} />
      ),
      cell: ({ row }) => row.original.customerEmail ?? emDash,
    },
  ]
}

function sharedTyreSetColumns(options: ColumnOptions): ColumnDef<TyreSet>[] {
  const { t, emDash } = options
  return [
    {
      accessorKey: 'vehiclePlate',
      header: ({ column }) => (
        <DataTableColumnHeader column={column} title={t('tyreStorage.list.columns.plate')} />
      ),
      cell: ({ row }) => row.original.vehiclePlate ?? emDash,
    },
    {
      accessorKey: 'season',
      meta: { hideOnTablet: true },
      header: ({ column }) => (
        <DataTableColumnHeader column={column} title={t('tyreStorage.list.columns.season')} />
      ),
      cell: ({ row }) => <StatusBadge status={row.original.season} />,
    },
    {
      accessorKey: 'status',
      meta: { mobile: 'status' },
      header: ({ column }) => (
        <DataTableColumnHeader column={column} title={t('tyreStorage.list.columns.status')} />
      ),
      cell: ({ row }) => (
        <span className="flex flex-wrap gap-1">
          <StatusBadge status={row.original.status} label={formatTyreSetStatusLabel(row.original.status)} />
          {row.original.preparedSince ? <StatusBadge status="RECOMMENDED" label={t('tyreStorage.prepare.prepared')} /> : null}
        </span>
      ),
    },
    {
      accessorKey: 'binLabel',
      meta: { mobile: 'details' },
      header: ({ column }) => (
        <DataTableColumnHeader column={column} title={t('tyreStorage.list.columns.bin')} />
      ),
      cell: ({ row }) => {
        const rackAndBin = formatTyreSetRackAndBin(row.original, emDash)
        const swapDue = row.original.plannedSwapOn ? formatIsoDateOnly(row.original.plannedSwapOn) : null
        return (
          <span className="text-sm text-muted-foreground md:text-foreground">
            {rackAndBin}
            {swapDue ? <span className="md:hidden"> · {swapDue}</span> : null}
          </span>
        )
      },
    },
    {
      accessorKey: 'plannedSwapOn',
      meta: { hideOnTablet: true },
      header: ({ column }) => (
        <DataTableColumnHeader column={column} title={t('tyreStorage.list.columns.swapDue')} />
      ),
      cell: ({ row }) =>
        row.original.plannedSwapOn ? formatIsoDateOnly(row.original.plannedSwapOn) : emDash,
    },
  ]
}

function feeColumn(t: TFunction<'inventory'>, feeCell: NonNullable<ColumnOptions['feeCell']>): ColumnDef<TyreSet> {
  return {
    id: 'fee',
    enableSorting: false,
    meta: { mobile: 'trailing', label: t('tyreStorage.list.columns.fee') },
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title={t('tyreStorage.list.columns.fee')} />
    ),
    cell: ({ row }) => feeCell(row.original),
  }
}

const TABLET_LEADING_KEYS = ['vehiclePlate', 'customerName', 'binLabel']

function tabletRank(column: ColumnDef<TyreSet>): number {
  const index = 'accessorKey' in column ? TABLET_LEADING_KEYS.indexOf(String(column.accessorKey)) : -1
  return index === -1 ? TABLET_LEADING_KEYS.length : index
}

/** Column definitions for the tyre storage list; due view adds phone and email. */
export function createTyreStorageListColumns(options: ColumnOptions): ColumnDef<TyreSet>[] {
  const { t, emDash } = options
  const columns: ColumnDef<TyreSet>[] = [
    {
      accessorKey: 'label',
      enableSorting: false,
      meta: { mobile: 'title' },
      header: ({ column }) => (
        <DataTableColumnHeader column={column} title={t('tyreStorage.list.columns.label')} />
      ),
      cell: ({ row }) => (
        <>
          <span className="font-medium">{row.original.label}</span>
          <span className="font-mono text-xs text-muted-foreground 2xl:hidden"> · {row.original.number}</span>
        </>
      ),
    },
    {
      accessorKey: 'number',
      // Below 2xl the number sits next to the label, so the key columns fit without horizontal scroll (AUT-2107).
      meta: { hideBelow2xl: true },
      header: ({ column }) => (
        <DataTableColumnHeader column={column} title={t('tyreStorage.list.columns.number')} />
      ),
      cell: ({ row }) => <span className="font-mono text-sm">{row.original.number}</span>,
    },
    {
      accessorKey: 'customerName',
      meta: { mobile: 'subtitle' },
      header: ({ column }) => (
        <DataTableColumnHeader column={column} title={t('tyreStorage.list.columns.customer')} />
      ),
      cell: ({ row }) => (
        <>
          <span>{row.original.customerName ?? emDash}</span>
          {row.original.vehiclePlate ? (
            <span className="md:hidden"> · {row.original.vehiclePlate}</span>
          ) : null}
        </>
      ),
    },
  ]
  if (options.viewMode === 'due') {
    columns.push(...dueContactColumns(options))
  }
  columns.push(...sharedTyreSetColumns(options))
  if (options.feeCell) {
    columns.push(feeColumn(options.t, options.feeCell))
  }
  if (options.tablet) {
    columns.sort((a, b) => tabletRank(a) - tabletRank(b))
  }
  // The due view is a fixed, unpaged list: no sort arrows that would do nothing.
  return options.viewMode === 'due'
    ? columns.map((column) => ({ ...column, enableSorting: false }))
    : columns
}
