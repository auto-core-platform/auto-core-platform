import { useEffect, useMemo, useRef, type Dispatch, type SetStateAction } from 'react'
import type { PaginationState } from '@tanstack/react-table'
import type { useGewaehrleistungDueListState } from '@/api/gewaehrleistung-due-list'
import type { VehicleGewaehrleistungDueRow } from '@/api/vehicle-stock'
import { useTranslation } from 'react-i18next'
import type { PhoneContact } from '@/components/customers/phone-contact-badge'
import type { CustomerContactHint } from '@/components/customers/CustomerContactHintBadges'
import { formatDateUtcMedium, localeCompareDisplay } from '@/lib/format'
import { companyContactPerson } from '@/lib/format-customer-name'
import type { CustomerPhoneNumber } from '@/lib/phone-digits'
import { viennaToday } from '@/lib/remaining-days'
import { matchesDueSearch, type DueSearchFields } from './gewaehrleistung-due-search'

function formatDueDate(value: string) {
  return formatDateUtcMedium(`${value.slice(0, 10)}T00:00:00Z`)
}

function customerName(row: VehicleGewaehrleistungDueRow) {
  return (
    row.customer.company_name ||
    [row.customer.first_name, row.customer.last_name].filter(Boolean).join(' ')
  )
}

/** Last day of the dealer guarantee: handover day plus the months, clamped to the month end; '' without handover or guarantee. */
export function garantieEndsOn(handedOver: string | null | undefined, months: number | null | undefined): string {
  if (!handedOver || !months) return ''
  const [year, month, day] = handedOver.slice(0, 10).split('-').map(Number)
  const total = month - 1 + months
  const targetYear = year + Math.floor(total / 12)
  const targetMonth = ((total % 12) + 12) % 12
  const lastDay = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate()
  return new Date(Date.UTC(targetYear, targetMonth, Math.min(day, lastDay))).toISOString().slice(0, 10)
}

export type DueRow = {
  id: string
  vehicleId: string
  vehicle: string
  vehicleDetail: string
  searchFields: DueSearchFields
  customer: string
  contactPerson: string | null
  customerId: string | null
  customerHint?: CustomerContactHint | null
  phone: string
  furtherPhones?: CustomerPhoneNumber[]
  phoneConsentAllowed: boolean
  phoneContact: PhoneContact
  email: string
  saleNumber: string
  siteName: string
  handedOver: string
  handedOverLabel: string
  warrantyEnds: string
  warrantyEndsLabel: string
  presumptionEnds: string
  presumptionEndsLabel: string
  garantieMonths: number | null
  garantieEnds: string
  garantieEndsLabel: string
  /** Sort value: end day, then months-only guarantees (`x…`), then none (`z`). */
  garantieSortKey: string
  stand: VehicleGewaehrleistungDueRow['stand']
  followUp: VehicleGewaehrleistungDueRow['follow_up']
  workOrder: VehicleGewaehrleistungDueRow['work_order']
}

/** Date label of an optional day; the placeholder when it is missing. */
function optionalDueDate(value: string | null | undefined, fallback: string) {
  return value ? formatDueDate(value) : fallback
}

/** Fields the browser search looks at: vehicle, sale, customer and the three dates. */
function dueSearchFields(row: VehicleGewaehrleistungDueRow): DueSearchFields {
  return {
    plate: row.vehicle.plate ?? '',
    make: row.vehicle.make,
    model: row.vehicle.model,
    vin: row.vehicle.vin ?? '',
    saleNumber: row.sale_number,
    customer: customerName(row),
    phone: row.customer.phone ?? '',
    furtherPhones: row.customer.further_phones?.map((entry) => entry.phone),
    dateLabels: [
      optionalDueDate(row.handed_over_at, ''),
      formatDueDate(row.gewaehrleistung_ends_on),
      optionalDueDate(row.presumption_ends_on, ''),
    ],
  }
}

/** Site of the sale; empty for a row without one. */
function siteNameOf(row: VehicleGewaehrleistungDueRow) {
  return row.site?.name ?? ''
}

/** Dealer guarantee of a row: months, end day and its label. */
function garantieFields(row: VehicleGewaehrleistungDueRow) {
  const garantieEnds = garantieEndsOn(row.handed_over_at, row.garantie_months)
  return {
    garantieMonths: row.garantie_months ?? null,
    garantieEnds,
    garantieEndsLabel: optionalDueDate(garantieEnds, ''),
    garantieSortKey: garantieEnds || (row.garantie_months ? `x${String(row.garantie_months).padStart(4, '0')}` : 'z'),
  }
}

export function mapDueRow(row: VehicleGewaehrleistungDueRow, emDash: string, notAvailable: string): DueRow {
  return {
    id: row.id,
    vehicleId: row.vehicle.id,
    vehicle: row.vehicle.plate || notAvailable,
    vehicleDetail: `${row.vehicle.make} ${row.vehicle.model} · ${row.vehicle.year}`,
    searchFields: dueSearchFields(row),
    customer: customerName(row) || emDash,
    contactPerson: companyContactPerson(row.customer),
    customerId: row.customer_id || null,
    phone: row.customer.phone ?? '',
    furtherPhones: row.customer.further_phones,
    customerHint: row.customer_hint,
    phoneConsentAllowed: row.phone_consent_allowed,
    phoneContact: row.phone_contact ?? (row.phone_consent_allowed ? 'GRANTED' : 'UNKNOWN'),
    email: row.customer.email ?? '',
    saleNumber: row.sale_number ?? '',
    siteName: siteNameOf(row),
    handedOver: row.handed_over_at?.slice(0, 10) ?? '',
    handedOverLabel: optionalDueDate(row.handed_over_at, emDash),
    warrantyEnds: row.gewaehrleistung_ends_on.slice(0, 10),
    warrantyEndsLabel: formatDueDate(row.gewaehrleistung_ends_on),
    presumptionEnds: row.presumption_ends_on?.slice(0, 10) ?? '',
    presumptionEndsLabel: optionalDueDate(row.presumption_ends_on, emDash),
    ...garantieFields(row),
    stand: row.stand ?? row.follow_up?.status ?? 'OPEN',
    followUp: row.follow_up ?? null,
    workOrder: row.work_order ?? null,
  }
}

/** The unpaged list is searched and sorted in the browser. */
export function filterAndSortRows(
  rows: DueRow[],
  search: string | undefined,
  sortField: string | undefined,
  sortDirection: 'asc' | 'desc' | undefined,
): DueRow[] {
  const term = search?.trim() ?? ''
  const matchingRows = term ? rows.filter((row) => matchesDueSearch(row.searchFields, term)) : rows
  const sorted =
    !sortField || !sortDirection
      ? matchingRows
      : [...matchingRows].sort((left, right) => {
          const a = String(left[sortField as keyof DueRow] ?? '')
          const b = String(right[sortField as keyof DueRow] ?? '')
          return localeCompareDisplay(a, b) * (sortDirection === 'desc' ? -1 : 1)
        })
  return isDefaultDueOrder(sortField, sortDirection) ? sinkLaterResubmissions(sorted) : sorted
}

/** The default order is soonest end first; any other sort is the user's explicit order. */
function isDefaultDueOrder(sortField: string | undefined, sortDirection: 'asc' | 'desc' | undefined) {
  return !sortField || (sortField === 'warrantyEnds' && sortDirection !== 'desc')
}

/** Cases whose resubmission day is still ahead wait at the end until that day (AUT-3672). */
function sinkLaterResubmissions(rows: DueRow[]): DueRow[] {
  const today = viennaToday()
  const waits = (row: DueRow) => (row.followUp?.follow_up_on ?? '') > today
  return [...rows.filter((row) => !waits(row)), ...rows.filter(waits)]
}

/** A changed filter starts on page 1, so a hit on the old page index is not cut off. */
export function useResetPageOnChange(
  filters: (string | number | undefined)[],
  setPagination: Dispatch<SetStateAction<PaginationState>>,
) {
  const filterKey = JSON.stringify(filters)
  const previous = useRef(filterKey)
  useEffect(() => {
    if (previous.current === filterKey) return
    previous.current = filterKey
    setPagination((current) => ({ ...current, pageIndex: 0 }))
  }, [filterKey, setPagination])
}

type DueQueryParams = { search?: string; sortField?: string; sortDirection?: 'asc' | 'desc' }
type DueListRows = { infinite: boolean; rows: VehicleGewaehrleistungDueRow[] }

/** Rows of the table: mapped, then (unpaged list only) searched, sorted and cut to the current page. */
export function useDueTableRows(listState: DueListRows, query: DueQueryParams, { pageIndex, pageSize }: PaginationState) {
  const { t } = useTranslation('vehicles')
  const emDash = t('shared.emDash')
  const notAvailable = t('shared.notAvailable')
  const rows = useMemo(
    () => listState.rows.map((row) => mapDueRow(row, emDash, notAvailable)),
    [listState.rows, emDash, notAvailable],
  )
  const { search, sortField, sortDirection } = query
  const filteredRows = useMemo(
    () => filterAndSortRows(rows, search, sortField, sortDirection),
    [search, sortField, sortDirection, rows],
  )
  // Infinite mode shows every loaded block; the unpaged list is searched, sorted and paged here.
  const pageRows = listState.infinite ? rows : filteredRows.slice(pageIndex * pageSize, (pageIndex + 1) * pageSize)
  return { filteredRows, pageRows }
}

/** Props the table takes from the list state: the infinite view, or loading, error and retry of the unpaged list. */
export function dueTableProps(listState: ReturnType<typeof useGewaehrleistungDueListState>) {
  return listState.infinite
    ? listState.tableProps
    : {
        isLoading: listState.isLoading,
        isError: listState.isError,
        hasUsableData: listState.hasUsableData,
        onRetry: () => void listState.refetch(),
      }
}
