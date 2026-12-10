import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import type { LegacyColumnDef as ColumnDef } from '@tanstack/react-table/legacy'
import { DataTable } from '@/components/data-table/DataTable'
import { DataTableColumnHeader } from '@/components/data-table/data-table-column-header'
import { useDataTableQuery } from '@/hooks/useDataTableQuery'
import { useGewaehrleistungDueListState } from '@/api/gewaehrleistung-due-list'
import type { GewaehrleistungDueWindow, VehicleGewaehrleistungDueRow } from '@/api/vehicle-stock'
import { formatDateUtcMedium, localeCompareDisplay } from '@/lib/format'
import { matchesDueSearch, type DueSearchFields } from './gewaehrleistung-due-search'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { ExpiredAwareDate, RemainingDaysCell } from '@/components/status/RemainingDaysCell'
import { PageHeader } from '@/components/layout/PageHeader'

import {
  CustomerEmailCell,
  CustomerNameLink,
  CustomerPhoneCell,
} from '@/components/customers/customer-contact-cells'

// The API serves the end day ascending; showing it as the active sort puts the arrow in the column header.
const DEFAULT_SORTING = [{ id: 'warrantyEnds', desc: false }]

const WINDOWS: readonly GewaehrleistungDueWindow[] = [30, 60, 90, 'expired']

function parseWindow(value: string): GewaehrleistungDueWindow {
  return value === 'expired' ? 'expired' : (Number(value) as 30 | 60 | 90)
}

function windowOptionLabel(t: TFunction<'vehicles'>, window: GewaehrleistungDueWindow) {
  return window === 'expired' ? t('gewaehrleistungDue.windowExpired') : t('gewaehrleistungDue.windowDays', { count: window })
}

function emptyKey(window: GewaehrleistungDueWindow) {
  return window === 'expired' ? 'gewaehrleistungDue.emptyExpired' : 'gewaehrleistungDue.empty'
}

function formatDueDate(value: string) {
  return formatDateUtcMedium(`${value.slice(0, 10)}T00:00:00Z`)
}

function customerName(row: VehicleGewaehrleistungDueRow) {
  return (
    row.customer.company_name ||
    [row.customer.first_name, row.customer.last_name].filter(Boolean).join(' ')
  )
}

function contactFields(row: VehicleGewaehrleistungDueRow) {
  return {
    customerId: row.customer_id || null,
    phone: row.customer.phone ?? '',
    phoneConsentAllowed: row.phone_consent_allowed,
    email: row.customer.email ?? '',
    saleNumber: row.sale_number ?? '',
  }
}

type DueRow = {
  id: string
  vehicleId: string
  vehicle: string
  vehicleDetail: string
  searchFields: DueSearchFields
  customer: string
  customerId: string | null
  phone: string
  phoneConsentAllowed: boolean
  email: string
  saleNumber: string
  handedOver: string
  handedOverLabel: string
  warrantyEnds: string
  warrantyEndsLabel: string
  presumptionEnds: string
  presumptionEndsLabel: string
}

export default function GewaehrleistungDueList() {
  const { t } = useTranslation('vehicles')
  useEffect(() => {
    void ensureNamespaceLoaded('vehicles')
  }, [])
  const navigate = useNavigate()
  const [windowDays, setWindowDays] = useState<GewaehrleistungDueWindow>(30)
  const { queryParams, ...tableState } = useDataTableQuery({ defaultPageSize: 25, initialSorting: DEFAULT_SORTING })
  const { setPagination } = tableState
  const { search } = queryParams
  const listState = useGewaehrleistungDueListState(windowDays, queryParams)
  const previousFilters = useRef({ windowDays, search })
  useEffect(() => {
    if (
      previousFilters.current.windowDays === windowDays &&
      previousFilters.current.search === search
    ) {
      return
    }
    previousFilters.current = { windowDays, search }
    setPagination((current) => ({ ...current, pageIndex: 0 }))
  }, [windowDays, search, setPagination])

  const emDash = t('shared.emDash')
  const notAvailable = t('shared.notAvailable')

  const rows = useMemo<DueRow[]>(
    () =>
      listState.rows.map((row) => ({
        id: row.id,
        vehicleId: row.vehicle.id,
        vehicle: row.vehicle.plate || notAvailable,
        vehicleDetail: `${row.vehicle.make} ${row.vehicle.model} · ${row.vehicle.year}`,
        searchFields: {
          plate: row.vehicle.plate ?? '',
          make: row.vehicle.make,
          model: row.vehicle.model,
          vin: row.vehicle.vin ?? '',
          saleNumber: row.sale_number,
          customer: customerName(row),
          phone: row.customer.phone ?? '',
          dateLabels: [
            row.handed_over_at ? formatDueDate(row.handed_over_at) : '',
            formatDueDate(row.gewaehrleistung_ends_on),
            row.presumption_ends_on ? formatDueDate(row.presumption_ends_on) : '',
          ],
        },
        customer: customerName(row) || emDash,
        ...contactFields(row),
        handedOver: row.handed_over_at?.slice(0, 10) ?? '',
        handedOverLabel: row.handed_over_at ? formatDueDate(row.handed_over_at) : emDash,
        warrantyEnds: row.gewaehrleistung_ends_on.slice(0, 10),
        warrantyEndsLabel: formatDueDate(row.gewaehrleistung_ends_on),
        presumptionEnds: row.presumption_ends_on?.slice(0, 10) ?? '',
        presumptionEndsLabel: row.presumption_ends_on
          ? formatDueDate(row.presumption_ends_on)
          : emDash,
      })),
    [listState.rows, emDash, notAvailable],
  )

  const { sortField, sortDirection } = queryParams
  const filteredRows = useMemo(() => {
    const term = search?.trim() ?? ''
    const matchingRows = term ? rows.filter((row) => matchesDueSearch(row.searchFields, term)) : rows
    if (!sortField || !sortDirection) return matchingRows
    return [...matchingRows].sort((left, right) => {
      const a = String(left[sortField as keyof DueRow] ?? '')
      const b = String(right[sortField as keyof DueRow] ?? '')
      return localeCompareDisplay(a, b) * (sortDirection === 'desc' ? -1 : 1)
    })
  }, [search, sortField, sortDirection, rows])

  // Infinite mode shows every loaded block; the unpaged list is searched, sorted and paged here.
  const pageRows = listState.infinite
    ? rows
    : filteredRows.slice(
        tableState.pagination.pageIndex * tableState.pagination.pageSize,
        (tableState.pagination.pageIndex + 1) * tableState.pagination.pageSize,
      )

  const columns = useMemo<ColumnDef<DueRow>[]>(
    () => [
      {
        accessorKey: 'vehicle',
        meta: { rowLink: true, mobile: 'title' },
        header: ({ column }) => (
          <DataTableColumnHeader column={column} title={t('gewaehrleistungDue.columns.vehicle')} />
        ),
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
        header: ({ column }) => (
          <DataTableColumnHeader column={column} title={t('gewaehrleistungDue.columns.customer')} />
        ),
        cell: ({ row }) => (
          <CustomerNameLink customerId={row.original.customerId} name={row.original.customer} />
        ),
      },
      {
        accessorKey: 'phone',
        meta: { mobile: 'additional' },
        header: ({ column }) => (
          <DataTableColumnHeader column={column} title={t('gewaehrleistungDue.columns.phone')} />
        ),
        cell: ({ row }) => (
          <CustomerPhoneCell
            phone={row.original.phone || null}
            phoneConsentAllowed={row.original.phoneConsentAllowed}
            emDash={emDash}
          />
        ),
      },
      {
        accessorKey: 'email',
        meta: { mobile: 'additional' },
        header: ({ column }) => (
          <DataTableColumnHeader column={column} title={t('gewaehrleistungDue.columns.email')} />
        ),
        cell: ({ row }) => <CustomerEmailCell email={row.original.email || null} emDash={emDash} />,
      },
      {
        accessorKey: 'saleNumber',
        meta: { mobile: 'additional' },
        header: ({ column }) => (
          <DataTableColumnHeader column={column} title={t('gewaehrleistungDue.columns.saleNumber')} />
        ),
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
        header: ({ column }) => (
          <DataTableColumnHeader column={column} title={t('gewaehrleistungDue.columns.handover')} />
        ),
        cell: ({ row }) => row.original.handedOverLabel,
      },
      {
        accessorKey: 'warrantyEnds',
        meta: { mobile: 'details' },
        header: ({ column }) => (
          <DataTableColumnHeader
            column={column}
            title={t('gewaehrleistungDue.columns.warrantyEnds')}
          />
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
        accessorKey: 'presumptionEnds',
        meta: { mobile: 'trailing' },
        header: ({ column }) => (
          <DataTableColumnHeader
            column={column}
            title={t('gewaehrleistungDue.columns.presumptionEnds')}
          />
        ),
        cell: ({ row }) =>
          row.original.presumptionEnds ? (
            <ExpiredAwareDate endsOn={row.original.presumptionEnds} label={row.original.presumptionEndsLabel} />
          ) : (
            row.original.presumptionEndsLabel
          ),
      },
    ],
    [t, emDash],
  )

  return (
    <div className="space-y-6">
      <PageHeader className="mb-0" title={t('gewaehrleistungDue.title')} description={t('gewaehrleistungDue.description')} />
      <label className="block max-w-xs space-y-1 text-sm">
        <span>{t('gewaehrleistungDue.windowLabel')}</span>
        <select
          aria-label={t('gewaehrleistungDue.windowAria')}
          className="h-10 w-full rounded-md border bg-background px-3 text-base md:text-sm"
          value={windowDays}
          onChange={(event) => setWindowDays(parseWindow(event.target.value))}
        >
          {WINDOWS.map((days) => (
            <option key={days} value={days}>
              {windowOptionLabel(t, days)}
            </option>
          ))}
        </select>
      </label>
      <DataTable
        columns={columns}
        data={pageRows}
        pageCount={Math.max(1, Math.ceil(filteredRows.length / tableState.pagination.pageSize))}
        emptyStateMessage={t(emptyKey(windowDays))}
        searchPlaceholder={t('gewaehrleistungDue.searchPlaceholder')}
        rowBehaviour={{
          getRowHref: (row) => `/vehicles/${row.vehicleId}`,
          getRowAccessibleName: (row) => t('list.rowAria', { vehicle: `${row.vehicle} ${row.vehicleDetail}` }),
          onRowClick: (row) => navigate(`/vehicles/${row.vehicleId}`),
        }}
        {...tableState}
        {...(listState.infinite
          ? listState.tableProps
          : {
              isLoading: listState.isLoading,
              isError: listState.isError,
              hasUsableData: listState.hasUsableData,
              onRetry: () => void listState.refetch(),
            })}
      />
    </div>
  )
}
