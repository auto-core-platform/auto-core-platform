import { cardRequestInit, type CardRequestOptions } from '@/api/card-request-timeout'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { getErrorCode, throwHttpError } from '@/lib/error-utils'
import { fetchWithAuth } from './client'
import { refreshAfterOrderCancel, refreshReceivables } from '@/api/receivables-refresh'
import { withScopeContextHeader } from '@/auth/scope-context-client'
import { readScopedOffset, scopedOffsetKey } from './offset-scope-gate'
import type { DataTableQueryParams } from '@/hooks/useDataTableQuery'
import { useCursorList, type CursorListQueryParams } from './cursor-list'
import { readOffsetPage } from './cursor-recovery'
import { buildDataTableUrl, resolveListSearch } from './data-table-query'
import {
  VEHICLE_STOCK_FILTER_PARAMS,
  vehicleStockEpisodeKey,
  vehicleStockFilterParams,
  withUsableVehicleStockFilters,
} from './vehicle-stock-filters'
import type { components } from './generated/openapi'
import { vehicleKeys } from './vehicles'
import type { VehicleSaleFinancing } from './vehicle-sale-financing'
import { isVehicleStockPatchOptimisticEligible } from '@/features/interaction/customer-vehicle-update-eligibility'
import { DETAIL_PREFETCH_GC_MS, DETAIL_PREFETCH_STALE_MS } from '@/lib/intent-prefetch'
import { optimisticMutationOptions } from '@/lib/optimistic-mutation'
import { patchRecordInCache, restoreRecordFields } from '@/lib/optimistic-record-patch'
import type { GewaehrleistungStatus } from '@/lib/vehicle-sale-warranty'

type VehicleStockCursorFilters = { search?: string; stock_status?: string }
type VehicleStockCursorParams = VehicleStockCursorFilters & { sortField?: string; sortDirection?: 'asc' | 'desc' }

/** Statuses of the filter select. PURCHASE_DRAFT lists the unfinished purchase drafts (offset paging only); the others are vehicle statuses. SOLD is absent on purpose: finalizing a sale clears the status (sold vehicles live in the sales report, AUT-1696). */
export const PURCHASE_DRAFT_STATUS = 'PURCHASE_DRAFT'
export const RESERVATION_EXPIRED_FILTER = 'RESERVATION_EXPIRED'
export const SALE_DRAFT_FILTER = 'SALE_DRAFT'
export const VEHICLE_STOCK_STATUS_OPTIONS = [
  'IN_STOCK',
  'RESERVED',
  RESERVATION_EXPIRED_FILTER,
  SALE_DRAFT_FILTER,
  'IN_PREP',
  'ON_ORDER',
  'PURCHASE_DRAFT',
] as const
export const VEHICLE_STOCK_SEARCH_FILTER_FIELDS = ['vin', 'plate', 'make', 'model', 'color']
const VEHICLE_STOCK_CURSOR_SORT_FIELDS = new Set([
  'make', 'model', 'year', 'vin', 'plate', 'color', 'stock_status', 'mileage', 'stock_days', 'updatedAt',
])

/**
 * Cursor paging needs a vehicle status (the draft filter lists purchase drafts, which the API pages by offset only)
 * and a whitelisted sort (ADR-0035, AUT-888); "all statuses" and every other sort stay on offset paging.
 */
export function isVehicleStockCursorMode({ stockStatus, sortField }: { stockStatus?: string; sortField?: string }): boolean {
  const statusExcludesDrafts =
    VEHICLE_STOCK_STATUS_OPTIONS.some((status) => status === stockStatus) && stockStatus !== PURCHASE_DRAFT_STATUS
  return statusExcludesDrafts && (!sortField || VEHICLE_STOCK_CURSOR_SORT_FIELDS.has(sortField))
}

export const vehicleStockKeys = {
  all: ['vehicle-stock'] as const,
  /** Offset and infinite list pages: what a field edit patches (a stock status change is never optimistic). */
  lists: () => [...vehicleStockKeys.all, 'list'] as const,
  list: (queryParams?: DataTableQueryParams) => [...vehicleStockKeys.lists(), queryParams] as const,
  cursorLists: () => [...vehicleStockKeys.all, 'cursor-list'] as const,
  cursorList: (params: VehicleStockCursorParams) => [...vehicleStockKeys.cursorLists(), params] as const,
  cappedCount: (filters: VehicleStockCursorFilters) =>
    [...vehicleStockKeys.all, 'capped-count', filters] as const,
  detail: (id: string) => [...vehicleStockKeys.all, 'detail', id] as const,
  moveTargets: (id: string) => [...vehicleStockKeys.all, 'move-targets', id] as const,
  purchases: () => [...vehicleStockKeys.all, 'purchases'] as const,
  purchase: (id: string) => [...vehicleStockKeys.purchases(), id] as const,
  purchaseReversal: (id: string) => [...vehicleStockKeys.purchases(), id, 'reversal'] as const,
  sale: (id: string) => [...vehicleStockKeys.all, 'sales', id] as const,
  saleAccessories: (saleId: string, search: string) => [...vehicleStockKeys.sale(saleId), 'accessories', search] as const,
  saleNovaProposal: (saleId: string) => [...vehicleStockKeys.sale(saleId), 'nova-proposal'] as const,
  saleReversal: (id: string) => [...vehicleStockKeys.all, 'sales', id, 'reversal'] as const,
  stockAgeReport: (filters: VehicleStockAgeReportFilters) =>
    [...vehicleStockKeys.all, 'reports', 'stock-age', filters] as const,
  marginReport: (filters: VehicleStockMarginReportFilters) =>
    [...vehicleStockKeys.all, 'reports', 'margin', filters] as const,
}

/** Stand filter of the warranty-due list (the API filter `followUpStand`; ACTIVE hides finished cases without a due day). */
export type GewaehrleistungFollowUpStand = 'ALL' | 'ACTIVE' | 'OPEN' | 'IN_PROGRESS' | 'DONE' | 'FOLLOW_UP_DUE'

export const vehicleGewaehrleistungKeys = {
  all: ['vehicle-gewaehrleistung'] as const,
  due: (days: GewaehrleistungDueWindow, stand: GewaehrleistungFollowUpStand, siteId?: string) =>
    siteId
      ? (['vehicle-gewaehrleistung', 'due', days, stand, siteId] as const)
      : (['vehicle-gewaehrleistung', 'due', days, stand] as const),
  /** Cursor chain, separate from the unpaged list so one mode never restarts the other. */
  cursorLists: () => [...vehicleGewaehrleistungKeys.all, 'cursor'] as const,
  cursorList: (params: CursorListQueryParams) => [...vehicleGewaehrleistungKeys.cursorLists(), params] as const,
  cappedCount: (filters: CursorListQueryParams) => [...vehicleGewaehrleistungKeys.all, 'capped-count', filters] as const,
}

type GewaehrleistungDueResponse = components['schemas']['GewaehrleistungDueListResponseDto']
type GewaehrleistungDueRow = components['schemas']['GewaehrleistungDueListItemDto']
type CreateVehicleSaleDto = components['schemas']['CreateVehicleSaleDto']
type PatchVehicleSaleDto = components['schemas']['PatchVehicleSaleDto']
export type VehicleSaleTradeInInput = components['schemas']['UpsertVehicleSaleTradeInDto']

/** Upcoming windows in days, or the Basisfrist that expired in the last 30 days. */
export type GewaehrleistungDueWindow = 30 | 60 | 90 | 'expired'

export function gewaehrleistungDueRangeParam(window: GewaehrleistungDueWindow): Record<string, string> {
  return window === 'expired' ? { expiredWithinDays: '30' } : { endsWithinDays: String(window) }
}

export function useGewaehrleistungDueList(
  days: GewaehrleistungDueWindow,
  stand: GewaehrleistungFollowUpStand,
  { enabled = true, siteId, cardTimeout }: { enabled?: boolean; siteId?: string } & CardRequestOptions = {},
) {
  return useQuery<GewaehrleistungDueResponse>({
    queryKey: vehicleGewaehrleistungKeys.due(days, stand, siteId),
    enabled,
    queryFn: async ({ signal }) => {
      const response = await fetchWithAuth(
        `/api/vehicle-stock/gewaehrleistung-due?${new URLSearchParams({ ...gewaehrleistungDueRangeParam(days), followUpStand: stand, ...(siteId ? { siteId } : {}) })}`,
        cardRequestInit(signal, { cardTimeout }),
      )
      if (!response.ok) throw new Error('Gewährleistungsfälligkeiten konnten nicht geladen werden')
      return response.json() as Promise<GewaehrleistungDueResponse>
    },
  })
}

export type VehicleGewaehrleistungDueRow = GewaehrleistungDueRow

export type VehicleStockAgeReportRow = components['schemas']['VehicleStockAgeReportRowDto']
export type VehicleStockAgeBucket = Exclude<VehicleStockAgeReportRow['age_bucket'], null> | 'over_90' | 'missing_date'
export type VehicleStockAgeReportFilters = {
  inventory_role?: string
  stock_status?: string
  /** Stichtag (`YYYY-MM-DD`); omitted = today. */
  asOf?: string
  bucket?: VehicleStockAgeBucket
  /** Only vehicles without a recorded cost basis. */
  missing_cost?: string
  /** Site UUID or ALL; omitted = active site. */
  siteId?: string
  /** Only one company (legal entity). */
  legalEntityId?: string
  sort?: string
  q?: string
  page?: number
  limit?: number
}
export type VehicleStockMarginReportFilters = {
  from: string
  to: string
  siteId?: string
  /** Only sales invoiced by this company (legal entity). */
  legalEntityId?: string
  /** Only sales of this salesperson (employee id). */
  sellerEmployeeId?: string
  sort?: string
  page?: number
  limit?: number
}
export type VehicleStockMarginReportRow = components['schemas']['VehicleStockMarginReportRowDto']
export type VehicleStockAgeReportResponse = components['schemas']['VehicleStockAgeReportResponseDto']
export type VehicleStockMarginReportResponse = components['schemas']['VehicleStockMarginReportResponseDto']

async function parseError(response: Response, fallback: string) {
  await throwHttpError(response, fallback)
}

function reportQuery(filters: Record<string, string | number | undefined>): string {
  const params = new URLSearchParams()
  Object.entries(filters).forEach(([key, value]) => {
    if (value !== undefined && value !== '') params.set(key, String(value))
  })
  return params.toString()
}

export function useVehicleStockAgeReport(filters: VehicleStockAgeReportFilters = {}, { enabled = true, ...options }: CardRequestOptions & { enabled?: boolean } = {}) {
  return useQuery<VehicleStockAgeReportResponse>({
    enabled,
    queryKey: vehicleStockKeys.stockAgeReport(filters),
    queryFn: async ({ signal }) => {
      const query = reportQuery(filters)
      const response = await fetchWithAuth(`/api/vehicle-stock/reports/stock-age${query ? `?${query}` : ''}`, cardRequestInit(signal, options))
      if (!response.ok) await parseError(response, 'Failed to fetch stock age report')
      return response.json()
    },
  })
}

export function useVehicleStockMarginReport(filters: VehicleStockMarginReportFilters, enabled = true) {
  return useQuery<VehicleStockMarginReportResponse>({
    queryKey: vehicleStockKeys.marginReport(filters),
    queryFn: async () => {
      const response = await fetchWithAuth(`/api/vehicle-stock/reports/margin?${reportQuery(filters)}`)
      if (!response.ok) await parseError(response, 'Failed to fetch vehicle margin report')
      return response.json()
    },
    enabled: enabled && Boolean(filters.from && filters.to && filters.from <= filters.to),
  })
}

const REPORT_EXPORT_PAGE_SIZE = 100

type ReportPage<Row> = { data: Row[]; meta: { pageCount: number } }

/** Loads page after page (API maximum 100 rows) until the last page or `maxRows`; `capped` tells that rows were left out. */
async function fetchAllReportRows<Row>(
  fetchPage: (page: number, limit: number) => Promise<ReportPage<Row>>,
  maxRows: number,
): Promise<{ rows: Row[]; capped: boolean }> {
  const rows: Row[] = []
  let page = 1
  let pageCount = 1
  while (page <= pageCount && rows.length < maxRows) {
    const result = await fetchPage(page, REPORT_EXPORT_PAGE_SIZE)
    rows.push(...result.data)
    pageCount = result.meta.pageCount
    page += 1
  }
  const capped = rows.length > maxRows || page <= pageCount
  return { rows: rows.slice(0, maxRows), capped }
}

/** All rows of the age report plus its stock value over every matching car; no value when cost is hidden. */
export async function fetchAllVehicleStockAgeRows(filters: Omit<VehicleStockAgeReportFilters, 'page' | 'limit'>, maxRows: number): Promise<{ rows: VehicleStockAgeReportRow[]; capped: boolean; costBasisTotal?: string }> {
  let costBasisTotal: string | undefined
  const result = await fetchAllReportRows<VehicleStockAgeReportRow>(async (page, limit) => {
    const response = await fetchWithAuth(`/api/vehicle-stock/reports/stock-age?${reportQuery({ ...filters, page, limit })}`)
    if (!response.ok) throw new Error('Failed to fetch stock age report')
    const body: VehicleStockAgeReportResponse = await response.json()
    costBasisTotal = body.summary?.totals?.cost_basis
    return body
  }, maxRows)
  return { ...result, costBasisTotal }
}

export function fetchAllVehicleStockMarginRows(filters: Omit<VehicleStockMarginReportFilters, 'page' | 'limit'>, maxRows: number) {
  return fetchAllReportRows<VehicleStockMarginReportRow>(async (page, limit) => {
    const response = await fetchWithAuth(`/api/vehicle-stock/reports/margin?${reportQuery({ ...filters, page, limit })}`)
    if (!response.ok) throw new Error('Failed to fetch vehicle margin report')
    return response.json()
  }, maxRows)
}

export type VehicleMarginVatCorrectionRow = {
  sale_id: string
  invoice_number: string | null
  invoice_date: string
  sale_price: string
  purchase_price: string | null
  tax_old: string
  tax_new: string | null
  difference: string | null
  exported: boolean
}

/** Invoiced sales whose stored margin VAT differs from sale price minus purchase price (AUT-3568). */
export async function fetchVehicleMarginVatCorrections(): Promise<VehicleMarginVatCorrectionRow[]> {
  const response = await fetchWithAuth('/api/vehicle-stock/reports/margin-vat-corrections')
  if (!response.ok) throw new Error('Failed to fetch margin VAT corrections')
  const body: { data: VehicleMarginVatCorrectionRow[] } = await response.json()
  return body.data
}

export type VehicleStockRow = {
  id: string
  make: string
  model: string
  year: number
  vin: string | null
  plate: string | null
  color: string | null
  stock_status: string | null
  inventory_role: string
  mileage: number | null
  /** Receipt date; "Standtage" count from it. Null for draft purchases. */
  stock_received_at?: string | null
  /** Gross asking price of the newest listing. */
  listing_price_gross_eur?: string | null
  draft_purchase_id?: string | null
  /** AUT-3581: the newest open sale draft of the car. */
  open_sale?: { id: string; sale_number: string; customer_name: string | null }
  /** AUT-3586: the draft row is an invoiced trade-in that is not booked in yet. */
  trade_in_pending?: boolean
  /** Draft purchase rows only: VP number and creation time (null on vehicles). */
  purchase_number?: string | null
  created_at?: string | null
  /** Open campaigns and recalls; the list flags the vehicle. */
  open_notice_count?: number
  /** AUT-4603: the arrival check found damage or missing parts that are not dealt with yet. */
  not_deliverable?: boolean
  /** The cover photo, shown as a thumbnail in the list. */
  cover_photo_id?: string | null
  location?: { id: string; name: string } | null
  reserved_for_customer?: {
    id: string
    first_name: string
    last_name: string
    company_name?: string | null
  } | null
  /** Last valid day of the reservation (`yyyy-MM-dd` or ISO timestamp). */
  reserved_until?: string | null
  reservation_note?: string | null
  reserved_by?: { id: string; firstName: string | null; lastName: string | null; email: string } | null
}

export type VehicleStockListResponse = {
  data: VehicleStockRow[]
  meta: {
    total: number
    page: number
    pageSize: number
    pageCount: number
  }
}

export type VehicleLedgerEntry = {
  id: string
  entry_type: string
  amount: string | number
  posting_date: string
  notes: string | null
  vehicle_purchase_id?: string | null
  vehicle_sale_id?: string | null
  workshop_order_id?: string | null
  /** Set on externally booked cost (AUT-1706). */
  /** Depreciation and bonus come only from the opening import. */
  cost_category?: VehicleCostCategory | 'DEPRECIATION' | 'BONUS' | null
  supplier?: string | null
  document_reference?: string | null
  /** Set on the entry that cancels another one. */
  reversal_of_id?: string | null
}

export type VehicleReservationEvent = 'RESERVED' | 'RESERVATION_CHANGED' | 'RESERVATION_RELEASED'

export type VehicleReservationEntry = {
  id: string
  occurred_at: string
  event: VehicleReservationEvent | null
  actor_name: string | null
  customer_name: string | null
  previous_customer_name: string | null
  reserved_until: string | null
  /** Deposit after this step (null once released). */
  deposit?: string | null
  /** Deposit the reservation held before this step. */
  previous_deposit?: string | null
  /** What happened to a deposit that left the reservation in this step. */
  deposit_resolution?: DepositResolution | null
  note: string | null
}

export type DepositMethod = 'CASH' | 'CARD' | 'BANK_TRANSFER'
export type DepositResolution = 'PAID_BACK' | 'CUSTOMER_CREDIT'
/** AUT-4688: how a deposit is paid back. */
export type PayBackMethod = 'BANK_TRANSFER' | 'CASH'

export type VehicleCostCategory = components['schemas']['CreateVehicleCostDto']['category']
export type CreateVehicleCostInput = components['schemas']['CreateVehicleCostDto']

/** An open loaner booking of a stock vehicle: reserved, or handed over and not yet back. */
export type VehicleLoanerBooking = {
  id: string
  status: 'RESERVED' | 'HANDED_OVER'
  planned_from: string
  planned_to: string
  customer: { id: string; first_name: string; last_name: string; company_name?: string | null }
}

export type VehicleStockSale = {
  id: string
  sale_number: string
  status: string
  customer?: { first_name: string; last_name: string; company_name?: string | null } | null
}

export type VehicleSoldSale = {
  id: string
  sale_number: string
  sold_on: string
  buyer_name: string | null
  sale_price: string
  days_to_sell: number | null
  /** Both absent without `vehicle_stock.cost.read`. */
  cost_basis_snapshot?: string | null
  gross_margin_eur?: string | null
  invoice: { id: string; invoice_number: string | null }
}

export type VehicleStockDetail = VehicleStockRow & {
  loaner_bookings?: VehicleLoanerBooking[]
  /** Absent without `vehicle_stock.cost.read`. */
  cost_basis?: string | number
  key_number: string | null
  registration_certificate_no: string | null
  first_registration_date?: string | null
  /** AUT-3604: §57a state computed from the vehicle's inspection records (stock detail only). */
  pickerl_due?: { due_month: string | null; status: string }
  co2_wltp_g_km?: number | null
  co2_nedc_g_km?: number | null
  typenschein_no?: string | null
  nova_class?: string | null
  emission_class?: string | null
  reserved_for_customer_id: string | null
  reservation_deposit?: string | number | null
  /** How and when the held deposit came in; method is null for one taken before this was recorded. */
  reservation_deposit_method?: DepositMethod | null
  reservation_deposit_received_on?: string | null
  reservation_deposit_receipt_number?: string | null
  /** AUT-4688: ACP is the register of this site, so a new deposit comes by bank transfer only. */
  reservation_deposit_acp_register?: boolean
  reserved_at?: string | null
  reservation_history?: VehicleReservationEntry[]
  location_id: string | null
  /** Absent without `vehicle_stock.cost.read`. */
  ledger_entries?: VehicleLedgerEntry[]
  stock_received_at?: string | null
  purchases: Array<{
    id: string
    purchase_number: string
    status: string
    vendor?: { id: string; name: string } | null
    customer?: { id: string; first_name: string; last_name: string; company_name?: string | null } | null
  }>
  sales: VehicleStockSale[]
  /** AUT-3598: the invoiced sale of a car that left the stock; absent or null while it is stock. */
  sold_sale?: VehicleSoldSale | null
  workshop_orders: Array<{ id: string; order_number: string; status: string; purpose: string }>
}

export type VehiclePurchaseTaxBasis = NonNullable<components['schemas']['ConfirmVehiclePurchaseTaxDto']['tax_basis']>

export type VehiclePurchase = {
  /** Only on the receive answer: custom fields cleared because the car lost its owner (AUT-4284). */
  cleared_custom_fields?: components['schemas']['ClearedCustomFieldDto'][]
  id: string
  purchase_number: string
  status: string
  seller_type: 'VENDOR' | 'CUSTOMER'
  vendor_id: string | null
  customer_id: string | null
  vin: string
  make: string
  model: string
  year: number
  engine_code: string | null
  plate: string | null
  color: string | null
  mileage: number | null
  /** AUT-4568: NoVA contained in the purchase price (EUR). */
  contained_nova_amount?: string | number | null
  key_number: string | null
  registration_certificate_no: string | null
  first_registration_date: string | null
  pickerl_valid_until?: string | null
  fuel_type: string | null
  power_kw: number | null
  /** Absent without `vehicle_stock.cost.read` once the purchase is no longer a draft. */
  purchase_price?: string | number
  /** AUT-3579: answer to the tax case; null while a business seller has not answered. */
  tax_basis?: VehiclePurchaseTaxBasis | null
  seller_invoice_number?: string | null
  inventory_role?: 'USED' | 'NEW' | 'DEMO'
  acquisition_kind?: 'DIRECT' | 'TRADE_IN' | 'OPENING_BALANCE'
  /** Set on an opening-balance purchase that the import wrote. */
  opening_import?: { job_id: string; file_name: string; applied_at: string | null } | null
  location_id: string | null
  vehicle_id: string | null
  customer?: {
    id: string
    type: 'PRIVATE' | 'COMPANY'
    first_name: string
    last_name: string
    company_name?: string | null
    email?: string | null
  } | null
}

type SaleWarrantyInputs = Partial<Pick<components['schemas']['CreateVehicleSaleDto'],
  'contract_concluded_at' | 'handed_over_at' | 'buyer_is_consumer' | 'gewaehrleistung_shortened_negotiated' | 'garantie_months' | 'garantie_terms' |
  'known_defects' | 'shortening_reason' | 'warranty_excluded' | 'eu_warranty_notice_shown' | 'previous_owner_count' | 'handover_items' | 'payment_method_note' | 'payment_terms_note' | 'oral_promises'>>
type SaleWarrantyResponseFields = {
  contract_concluded_at?: string | null
  handed_over_at?: string | null
  buyer_is_consumer?: boolean | null
  gewaehrleistung_shortened_negotiated?: boolean | null
  gewaehrleistung_note?: string | null
  gewaehrleistung_ends_on?: string | null
  presumption_ends_on?: string | null
  /** Basisfrist badge status, computed by the API on the Europe/Vienna day; null without a snapshot. */
  gewaehrleistung_status?: GewaehrleistungStatus | null
  gewaehrleistung_ends_on_expired?: boolean
  presumption_ends_on_expired?: boolean
  garantie_months?: number | null
  garantie_terms?: string | null
  known_defects?: string | null
  shortening_reason?: string | null
  warranty_excluded?: boolean
  eu_warranty_notice_shown?: boolean
  previous_owner_count?: number | null
  handover_items?: string | null
  payment_method_note?: string | null
  payment_terms_note?: string | null
  oral_promises?: string | null
  kaufvertrag_generated_at?: string | null
  kaufvertrag_generation_error?: string | null
}

/** Trade-in vehicle the buyer hands over on this sale; `purchase_price` is the allowance. */
export type VehicleSaleTradeInPurchase = {
  id: string
  purchase_number: string
  status: 'DRAFT' | 'RECEIVED' | 'CANCELLED'
  vin: string | null
  make: string
  model: string
  year: number
  mileage: number | null
  agreed_condition?: string | null
  valid_until?: string | null
  first_registration_date: string | null
  plate: string | null
  color: string | null
  purchase_price: string | number
  /** AUT-4240: set only when an AT trade-in is worth less than the allowance. */
  trade_in_actual_value?: string | number | null
}

export type VehicleSaleVehicle = Pick<VehicleStockRow, 'id' | 'make' | 'model' | 'year' | 'vin' | 'plate' | 'color' | 'inventory_role' | 'mileage' | 'stock_status'> &
  Pick<VehicleStockDetail, 'first_registration_date' | 'co2_wltp_g_km' | 'co2_nedc_g_km' | 'typenschein_no' | 'nova_class'>

export type VehicleSaleLineType = 'VEHICLE' | 'ACCESSORY' | 'FITTING' | 'TRANSFER' | 'REGISTRATION_FEE' | 'OTHER' | 'DISCOUNT' | 'NOVA'

export type VehicleSaleLine = {
  /** Null for the car's position of a sale that has no stored positions yet. */
  id: string | null
  line_type: VehicleSaleLineType
  position: number
  description: string
  quantity: string | number
  unit_price_gross: string | number
  total_gross: string | number
  discount_target_line_id: string | null
  /** Set on an accessory picked from the parts store (AUT-4551). */
  catalog_item_id?: string | null
  /** AUT-4550: money paid in the buyer's name carries no VAT and is no revenue. */
  tax_rule?: 'STANDARD' | 'PASS_THROUGH' | 'NOVA'
  /** Receipt number of that money. */
  pass_through_reference?: string | null
  /** The internal order this position was put on; `open` until the order is finished. */
  internal_order?: { id: string; order_number: string; open: boolean } | null
  /** AUT-4555: how the NoVA amount was made; `CHECK` until it fits the sale again. */
  nova?: {
    source: 'CALCULATOR' | 'MANUAL'
    state: 'OK' | 'CHECK'
    rate: number | null
    co2: number | null
    malus: string | null
    deduction: string | null
    source_text: string | null
    net_base: string | null
    tax_date: string | null
    paid_reason: string | null
    warnings: string[]
  } | null
}

export type VehicleSale = Omit<SaleWarrantyInputs, keyof SaleWarrantyResponseFields> & SaleWarrantyResponseFields & {
  id: string
  sale_number: string
  status: string
  vehicle_id: string
  customer_id: string
  sale_price: string | number
  /** Set together on a cancelled draft (AUT-4543). */
  cancel_reason?: string | null
  cancelled_at?: string | null
  lines?: VehicleSaleLine[]
  total_gross?: string | number
  /** The car's internal order that still has to be finished before invoicing (AUT-4551); drafts only. */
  open_internal_order?: { id: string; order_number: string } | null
  /** Responsible salesperson (employee); null for sales without one. */
  seller_employee_id?: string | null
  cost_basis_preview?: string | number
  margin_vat_preview?: string | number | null
  /** Einkaufspreis the margin VAT deducts; absent without the cost right. */
  purchase_price_preview?: string | number | null
  /** Draft without a recorded purchase price: it cannot be invoiced. */
  purchase_price_missing?: boolean
  /** AUT-3579: the tax type this sale is (or was) invoiced with. */
  tax_scheme_preview?: 'STANDARD' | 'MARGIN'
  /** Tax type of the stock vehicle itself; a margin car may be waived to standard per sale. */
  vehicle_tax_scheme?: 'STANDARD' | 'MARGIN'
  /** Set while the car's business purchase has no tax answer yet; the sale cannot be finalized. */
  tax_unconfirmed_purchase_id?: string | null
  margin_waived?: boolean
  net_price_preview?: string | number
  /** Standard-VAT sales only. */
  vat_preview?: string | number | null
  /** Net sale minus net cost; absent without the cost right. */
  gross_profit_preview?: string | number | null
  /** Null while the loan on the trade-in has no amount. */
  amount_due_preview?: string | number | null
  /** Deposit from the buyer's reservation; kept on the sale after it was invoiced. */
  reservation_deposit?: string | number | null
  /** AUT-4689: false on a draft whose deposit a down payment invoice took over. */
  reservation_deposit_held?: boolean
  trade_in_purchase?: VehicleSaleTradeInPurchase | null
  trade_in_purchase_id?: string | null
  /** AUT-4240: AT margin draft, the trade-in asks for its actual value. */
  trade_in_actual_value_applies?: boolean
  /** AUT-4601: how the trade-in value splits between bank and buyer; null without a loan. */
  trade_in_loan?: components['schemas']['VehicleLoanSplitDto'] | null
  /** AUT-4601: the bank has not sent the papers of the sold car yet. */
  loan_papers_missing?: boolean
  /** AUT-4600: loan or leasing; null when the customer pays with own money. */
  financing?: VehicleSaleFinancing | null
  /** Vehicle facts the sale needs; readable with `vehicle_sale.read`, without the stock endpoint. */
  vehicle?: VehicleSaleVehicle | null
  invoice?: { id: string; invoice_number: string | null; tax_mode: string }
  customer?: {
    id: string
    type: 'PRIVATE' | 'COMPANY'
    first_name: string
    last_name: string
    company_name?: string | null
    email?: string | null
    address_country?: string | null
  } | null
  /** AUT-3330: the Steuerfall; DOMESTIC unless a person confirmed another one. */
  tax_case?: string
}

export type CreateVehiclePurchaseInput = {
  seller_type: 'VENDOR' | 'CUSTOMER'
  vendor_id?: string
  customer_id?: string
  vin: string
  make: string
  model: string
  year: number
  engine_code?: string
  plate?: string
  color?: string
  mileage?: number
  contained_nova_amount?: number
  key_number?: string
  registration_certificate_no?: string
  first_registration_date?: string
  pickerl_valid_until?: string | null
  fuel_type?: string
  power_kw?: number
  purchase_price: number
  location_id?: string
  tax_basis?: VehiclePurchaseTaxBasis
  seller_invoice_number?: string
  inventory_role?: 'USED' | 'NEW' | 'DEMO'
}

/** Optional vehicle details of a purchase; an update clears one by sending `null`. */
type ClearablePurchaseField =
  | 'plate'
  | 'color'
  | 'mileage'
  | 'key_number'
  | 'registration_certificate_no'
  | 'first_registration_date'
  | 'fuel_type'
  | 'power_kw'
  | 'tax_basis'
  | 'seller_invoice_number'
  | 'contained_nova_amount'

export type PatchVehiclePurchaseInput = Partial<Omit<CreateVehiclePurchaseInput, ClearablePurchaseField>> & {
  [Field in ClearablePurchaseField]?: CreateVehiclePurchaseInput[Field] | null
}

export type PatchVehicleStockInput = {
  location_id?: string | null
  reserved_for_customer_id?: string | null
  /** The reservation the screen showed; a write that no longer matches is refused (409). */
  expected_reserved_for_customer_id?: string | null
  expected_reserved_at?: string | null
  reserved_until?: string | null
  reservation_note?: string | null
  reservation_deposit?: number | null
  reservation_deposit_method?: DepositMethod | null
  reservation_deposit_received_on?: string | null
  reservation_deposit_receipt_number?: string | null
  /** Required when a held deposit leaves the reservation. */
  reservation_deposit_resolution?: DepositResolution
  /** Required when the resolution is PAID_BACK. */
  reservation_deposit_payback_method?: PayBackMethod
  mileage?: number
  color?: string
  key_number?: string
  registration_certificate_no?: string
  first_registration_date?: string | null
  co2_wltp_g_km?: number | null
  co2_nedc_g_km?: number | null
  typenschein_no?: string | null
  nova_class?: string | null
  emission_class?: string | null
}

export function useVehicleStock(
  queryParams?: DataTableQueryParams,
  /** `fresh`: read even when cached (page 1 of an offset-latch handoff). `scopeDigest`: the stock list's scope gate. */
  options?: { enabled?: boolean; offsetEpisodeKey?: string; fresh?: boolean; scopeDigest?: string },
) {
  const offsetEpisodeKey = options?.offsetEpisodeKey
  const scopeDigest = options?.scopeDigest
  return useQuery<VehicleStockListResponse>({
    queryKey: scopedOffsetKey(vehicleStockKeys.list(queryParams), scopeDigest),
    enabled: options?.enabled ?? true,
    ...(options?.fresh ? { staleTime: 0 } : {}),
    queryFn: () => readScopedOffset(scopeDigest, () => readOffsetPage(offsetEpisodeKey, queryParams?.page, async () => {
      const url = buildDataTableUrl('/api/vehicle-stock', withUsableVehicleStockFilters(queryParams), {
        searchFallbackFilterFields: VEHICLE_STOCK_SEARCH_FILTER_FIELDS,
        exactFilterMap: { stock_status: 'stock_status', ...VEHICLE_STOCK_FILTER_PARAMS },
      })
      const response = await fetchWithAuth(url, withScopeContextHeader())
      if (!response.ok) throw new Error('Failed to fetch vehicle stock')
      return (await response.json()) as VehicleStockListResponse
    })),
  })
}

/** Infinite dealer-stock list (cap 2,000 rows) with its capped count; idle while the offset list is in charge. */
export function useVehicleStockCursorList(queryParams: DataTableQueryParams, enabled: boolean) {
  const filters = {
    search: resolveListSearch(queryParams, VEHICLE_STOCK_SEARCH_FILTER_FIELDS),
    stock_status: queryParams.filters.find((filter) => filter.field === 'stock_status')?.value,
    ...vehicleStockFilterParams(queryParams),
  }
  const params = { ...filters, sortField: queryParams.sortField, sortDirection: queryParams.sortDirection }
  return useCursorList<VehicleStockRow>({
    enabled,
    path: '/api/vehicle-stock',
    countPath: '/api/vehicle-stock/capped-count',
    semanticEpisodeKey: vehicleStockEpisodeKey(params),
    listKey: vehicleStockKeys.cursorList(params),
    countKey: vehicleStockKeys.cappedCount(filters),
    params,
    countParams: filters,
  })
}

export const VEHICLE_STOCK_DETAIL_STALE_MS = DETAIL_PREFETCH_STALE_MS

export function vehicleStockDetailQueryOptions(vehicleId: string) {
  return {
    queryKey: vehicleStockKeys.detail(vehicleId),
    queryFn: async () => {
      const response = await fetchWithAuth(`/api/vehicle-stock/${vehicleId}`)
      if (!response.ok) throw new Error('Failed to fetch vehicle stock')
      return response.json() as Promise<VehicleStockDetail>
    },
    staleTime: VEHICLE_STOCK_DETAIL_STALE_MS,
    gcTime: DETAIL_PREFETCH_GC_MS,
  }
}

export function useVehicleStockDetail(vehicleId: string) {
  return useQuery<VehicleStockDetail>({
    ...vehicleStockDetailQueryOptions(vehicleId),
    enabled: !!vehicleId,
  })
}

type PatchVehicleStockVariables = { vehicleId: string; patch: PatchVehicleStockInput }

// Descriptive fields only (see the predicate); detail and every cached list page (offset or infinite) are patched.
const patchVehicleStockOptimistic = optimisticMutationOptions<unknown, PatchVehicleStockVariables>({
  queryKey: ({ vehicleId }) => vehicleStockKeys.detail(vehicleId),
  mutationKey: [...vehicleStockKeys.all, 'patch'],
  entityId: ({ vehicleId }) => vehicleId,
  shouldOptimistic: ({ patch }) => isVehicleStockPatchOptimisticEligible(patch),
  apply: (cache, { vehicleId, patch }) => patchRecordInCache(cache, vehicleId, patch),
  revert: (cache, { vehicleId, patch }, snapshot) => restoreRecordFields(cache, vehicleId, Object.keys(patch), snapshot),
  prefixCaches: [vehicleStockKeys.lists, vehicleStockKeys.cursorLists].map((queryKey) => ({
    queryKey,
    apply: (cache: unknown, { vehicleId, patch }: PatchVehicleStockVariables) =>
      patchRecordInCache(cache, vehicleId, patch),
    revert: (cache: unknown, { vehicleId, patch }: PatchVehicleStockVariables, snapshot: unknown) =>
      restoreRecordFields(cache, vehicleId, Object.keys(patch), snapshot),
  })),
})

export function usePatchVehicleStock(vehicleId: string) {
  const queryClient = useQueryClient()
  const { mutateAsync, ...mutation } = useMutation({
    ...patchVehicleStockOptimistic,
    mutationFn: async ({ patch }: PatchVehicleStockVariables) => {
      const response = await fetchWithAuth(`/api/vehicle-stock/${vehicleId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      })
      if (!response.ok) await parseError(response, 'Failed to update vehicle stock')
      return response.json()
    },
    // Location and reservation (and the other server-confirmed fields) refetch every stock projection here.
    onSuccess: (_data, { patch }) => {
      if (!isVehicleStockPatchOptimisticEligible(patch)) {
        void queryClient.invalidateQueries({ queryKey: vehicleStockKeys.all })
      }
    },
  })
  return { ...mutation, mutateAsync: (patch: PatchVehicleStockInput) => mutateAsync({ vehicleId, patch }) }
}

export function useCreateVehicleCost(vehicleId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: [...vehicleStockKeys.all, 'cost', 'create'],
    mutationFn: async (input: CreateVehicleCostInput) => {
      const response = await fetchWithAuth(`/api/vehicle-stock/${vehicleId}/costs`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input),
      })
      if (!response.ok) await parseError(response, 'Failed to book vehicle cost')
      return response.json()
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: vehicleStockKeys.all }),
  })
}

export function useReverseVehicleCost(vehicleId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: [...vehicleStockKeys.all, 'cost', 'reverse'],
    mutationFn: async (entryId: string) => {
      const response = await fetchWithAuth(`/api/vehicle-stock/${vehicleId}/costs/${entryId}/reverse`, {
        method: 'POST',
      })
      if (!response.ok) await parseError(response, 'Failed to cancel vehicle cost')
      return response.json()
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: vehicleStockKeys.all }),
  })
}

export function vehiclePurchaseDetailQueryOptions(id: string) {
  return {
    queryKey: vehicleStockKeys.purchase(id),
    queryFn: async () => {
      const response = await fetchWithAuth(`/api/vehicle-purchases/${id}`)
      if (!response.ok) throw new Error('Failed to fetch vehicle purchase')
      return response.json() as Promise<VehiclePurchase>
    },
    staleTime: VEHICLE_STOCK_DETAIL_STALE_MS,
    gcTime: DETAIL_PREFETCH_GC_MS,
  }
}

export function useVehiclePurchase(id: string) {
  return useQuery<VehiclePurchase>({
    ...vehiclePurchaseDetailQueryOptions(id),
    enabled: !!id && id !== 'new',
  })
}

export type PurchaseVinCheck = { inStock: boolean; vehicleId: string | null; knownVehicleId?: string | null }

/** Asks whether the VIN already belongs to an active stock vehicle of the tenant. */
export async function checkPurchaseVin(vin: string): Promise<PurchaseVinCheck> {
  const response = await fetchWithAuth(`/api/vehicle-purchases/vin-check?vin=${encodeURIComponent(vin)}`)
  if (!response.ok) await parseError(response, 'Failed to check VIN')
  return response.json() as Promise<PurchaseVinCheck>
}

export function useCreateVehiclePurchase() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: [...vehicleStockKeys.all, 'purchase', 'create'],
    mutationFn: async (data: CreateVehiclePurchaseInput) => {
      const response = await fetchWithAuth('/api/vehicle-purchases', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      })
      if (!response.ok) await parseError(response, 'Failed to create vehicle purchase')
      return response.json() as Promise<VehiclePurchase>
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: vehicleStockKeys.all })
    },
  })
}

/** The contract card compares its newest version with the purchase, so every purchase change reloads it (AUT-4509). */
export const purchaseContractKey = (purchaseId: string) => ['vehicle-purchase-contract', purchaseId] as const

export function useUpdateVehiclePurchase() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: [...vehicleStockKeys.all, 'purchase', 'update'],
    mutationFn: async ({ id, data }: { id: string; data: PatchVehiclePurchaseInput }) => {
      const response = await fetchWithAuth(`/api/vehicle-purchases/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      })
      if (!response.ok) await parseError(response, 'Failed to update vehicle purchase')
      return response.json() as Promise<VehiclePurchase>
    },
    onSuccess: (purchase) => {
      queryClient.setQueryData(vehicleStockKeys.purchase(purchase.id), purchase)
      void queryClient.invalidateQueries({ queryKey: purchaseContractKey(purchase.id) })
      void queryClient.invalidateQueries({ queryKey: vehicleStockKeys.all })
    },
  })
}

export function useReceiveVehiclePurchase() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: [...vehicleStockKeys.all, 'purchase', 'receive'],
    mutationFn: async ({
      id,
      confirmStockDataOverwrite,
      keepPartyIds,
    }: {
      id: string
      confirmStockDataOverwrite?: boolean
      keepPartyIds?: string[]
    }) => {
      const response = await fetchWithAuth(`/api/vehicle-purchases/${id}/receive`, {
        method: 'POST',
        ...(confirmStockDataOverwrite || keepPartyIds?.length
          ? {
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                ...(confirmStockDataOverwrite && { confirm_stock_data_overwrite: true }),
                ...(keepPartyIds?.length && { keep_party_ids: keepPartyIds }),
              }),
            }
          : {}),
      })
      if (!response.ok) await parseError(response, 'Failed to receive vehicle')
      return response.json() as Promise<VehiclePurchase>
    },
    onSuccess: (purchase) => {
      queryClient.setQueryData(vehicleStockKeys.purchase(purchase.id), purchase)
      void queryClient.invalidateQueries({ queryKey: vehicleStockKeys.all })
    },
  })
}

export function useAddVehiclePurchasePrice() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: [...vehicleStockKeys.all, 'purchase', 'opening-price'],
    mutationFn: async ({ id, purchasePrice }: { id: string; purchasePrice: number }) => {
      const response = await fetchWithAuth(`/api/vehicle-purchases/${id}/opening-price`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ purchase_price: purchasePrice }),
      })
      if (!response.ok) await parseError(response, 'Failed to add the purchase price')
      return response.json() as Promise<{ id: string; purchase_price: string }>
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: vehicleStockKeys.all })
    },
  })
}

/** AUT-3579: answers the tax case of a stored purchase that has none yet (old stock, trade-in). */
export function useConfirmVehiclePurchaseTax() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: [...vehicleStockKeys.all, 'purchase', 'tax-basis'],
    mutationFn: async ({ id, data }: { id: string; data: components['schemas']['ConfirmVehiclePurchaseTaxDto'] }) => {
      const response = await fetchWithAuth(`/api/vehicle-purchases/${id}/tax-basis`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      })
      if (!response.ok) await parseError(response, 'Failed to save the tax case')
      return response.json() as Promise<VehiclePurchase>
    },
    onSuccess: (_purchase, { id }) => {
      void queryClient.invalidateQueries({ queryKey: purchaseContractKey(id) })
      void queryClient.invalidateQueries({ queryKey: vehicleStockKeys.all })
    },
  })
}

/** AUT-3579: tax the whole price of a margin car at the standard rate, per sale. */
export function useSetVehicleSaleMarginWaiver() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: [...vehicleStockKeys.all, 'sale', 'margin-waiver'],
    mutationFn: async ({ id, waived }: { id: string; waived: boolean }) => {
      const response = await fetchWithAuth(`/api/vehicle-sales/${id}/margin-waiver`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ waived }),
      })
      if (!response.ok) await parseError(response, 'Failed to change the tax type of the sale')
      return response.json() as Promise<VehicleSale>
    },
    onSuccess: (sale) => {
      queryClient.setQueryData(vehicleStockKeys.sale(sale.id), sale)
      void queryClient.invalidateQueries({ queryKey: vehicleStockKeys.sale(sale.id) })
    },
  })
}

export function useDeleteVehiclePurchase() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: [...vehicleStockKeys.all, 'purchase', 'delete'],
    mutationFn: async (id: string) => {
      const response = await fetchWithAuth(`/api/vehicle-purchases/${id}`, {
        method: 'DELETE',
      })
      if (!response.ok) await parseError(response, 'Failed to delete vehicle purchase')
      return id
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: vehicleStockKeys.all })
    },
  })
}

export type VehiclePurchaseReversalStatus = components['schemas']['VehiclePurchaseReversalStatusDto']

/** Whether a received purchase may be cancelled, and why not (AUT-3576). */
export function useVehiclePurchaseReversal(purchaseId: string, enabled: boolean) {
  return useQuery<VehiclePurchaseReversalStatus>({
    // Below the vehicle-stock root: stock and sale mutations refresh it.
    queryKey: vehicleStockKeys.purchaseReversal(purchaseId),
    queryFn: async () => {
      const response = await fetchWithAuth(`/api/vehicle-purchases/${purchaseId}/reversal`)
      if (!response.ok) await parseError(response, 'Failed to check the purchase cancellation')
      return response.json() as Promise<VehiclePurchaseReversalStatus>
    },
    enabled,
  })
}

export function useReverseVehiclePurchase() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: [...vehicleStockKeys.all, 'purchase', 'reverse'],
    mutationFn: async ({ id, reason }: { id: string; reason: string }) => {
      const response = await fetchWithAuth(`/api/vehicle-purchases/${id}/reverse`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason }),
      })
      if (!response.ok) await parseError(response, 'Failed to cancel vehicle purchase')
      return response.json() as Promise<VehiclePurchaseReversalStatus>
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: vehicleStockKeys.all })
    },
  })
}

export function useVehicleSale(id: string) {
  return useQuery<VehicleSale>({
    queryKey: vehicleStockKeys.sale(id),
    queryFn: async () => {
      const response = await fetchWithAuth(`/api/vehicle-sales/${id}`)
      if (!response.ok) throw new Error('Failed to fetch vehicle sale')
      return response.json()
    },
    enabled: !!id && id !== 'new',
  })
}

export function useCreateVehicleSale() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: [...vehicleStockKeys.all, 'sale', 'create'],
    mutationFn: async (data: CreateVehicleSaleDto) => {
      const response = await fetchWithAuth('/api/vehicle-sales', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      })
      if (!response.ok) await parseError(response, 'Failed to create vehicle sale')
      return response.json() as Promise<VehicleSale>
    },
    // AUT-3581: another draft appeared meanwhile; the refetched vehicle lets the page ask.
    onError: (error) => {
      if (getErrorCode(error) === 'VEHICLE_SALE_DRAFT_EXISTS') {
        void queryClient.invalidateQueries({ queryKey: vehicleStockKeys.all })
      }
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: vehicleStockKeys.all })
      void queryClient.invalidateQueries({ queryKey: vehicleKeys.all })
      void queryClient.invalidateQueries({ queryKey: vehicleGewaehrleistungKeys.all })
    },
  })
}

export function useUpdateVehicleSale() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: [...vehicleStockKeys.all, 'sale', 'update'],
    mutationFn: async ({ id, data }: { id: string; data: PatchVehicleSaleDto }) => {
      const response = await fetchWithAuth(`/api/vehicle-sales/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      })
      if (!response.ok) await parseError(response, 'Failed to update vehicle sale')
      return response.json() as Promise<VehicleSale>
    },
    onSuccess: (sale) => {
      queryClient.setQueryData(vehicleStockKeys.sale(sale.id), sale)
      void queryClient.invalidateQueries({ queryKey: vehicleStockKeys.sale(sale.id) })
      void queryClient.invalidateQueries({ queryKey: vehicleKeys.all })
      void queryClient.invalidateQueries({ queryKey: vehicleGewaehrleistungKeys.all })
    },
  })
}

/** Cancels a sale draft; the buyer's reservation ends and the draft trade-in is removed (AUT-4543). */
export function useCancelVehicleSale() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: [...vehicleStockKeys.all, 'sale', 'cancel'],
    mutationFn: async ({ id, ...input }: { id: string } & components['schemas']['CancelVehicleSaleDto']) => {
      const response = await fetchWithAuth(`/api/vehicle-sales/${id}/cancel`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input),
      })
      if (!response.ok) await parseError(response, 'Failed to cancel vehicle sale')
      return response.json() as Promise<VehicleSale>
    },
    onSuccess: (sale) => {
      queryClient.setQueryData(vehicleStockKeys.sale(sale.id), sale)
      void queryClient.invalidateQueries({ queryKey: vehicleStockKeys.all })
      void queryClient.invalidateQueries({ queryKey: vehicleKeys.all })
      void queryClient.invalidateQueries({ queryKey: vehicleGewaehrleistungKeys.all })
      refreshAfterOrderCancel(queryClient)
    },
  })
}

export type VehicleSaleLineChange =
  | { type: 'add'; data: components['schemas']['CreateVehicleSaleLineDto'] }
  | { type: 'update'; lineId: string; data: components['schemas']['PatchVehicleSaleLineDto'] }
  | { type: 'remove'; lineId: string; internalOrder?: InternalOrderResolution }

/** What happens to a position on an open internal order when it leaves the sale. */
export type InternalOrderResolution = 'remove' | 'keep'

/** One literal call per method, so the API route check can read them. */
function sendVehicleSaleLine(saleId: string, change: VehicleSaleLineChange): Promise<Response> {
  const headers = { 'Content-Type': 'application/json' }
  if (change.type === 'add') {
    return fetchWithAuth(`/api/vehicle-sales/${saleId}/lines`, { method: 'POST', headers, body: JSON.stringify(change.data) })
  }
  if (change.type === 'update') {
    return fetchWithAuth(`/api/vehicle-sales/${saleId}/lines/${change.lineId}`, { method: 'PATCH', headers, body: JSON.stringify(change.data) })
  }
  const query = change.internalOrder ? `?internal_order=${change.internalOrder}` : ''
  return fetchWithAuth(`/api/vehicle-sales/${saleId}/lines/${change.lineId}${query}`, { method: 'DELETE' })
}

/** Adds, changes or removes a position of a draft sale; the answer is the sale with its new totals. */
export async function requestVehicleSaleLine(saleId: string, change: VehicleSaleLineChange): Promise<VehicleSale> {
  const response = await sendVehicleSaleLine(saleId, change)
  if (!response.ok) await parseError(response, 'Failed to save the sale position')
  return response.json() as Promise<VehicleSale>
}

/** A write on a draft sale answers with the sale and its new totals; this puts it on the page. */
export function useStoreWrittenSale(saleId: string) {
  const queryClient = useQueryClient()
  return async (sale: VehicleSale) => {
    // A reload still running from the save before would put the old positions back.
    await queryClient.cancelQueries({ queryKey: vehicleStockKeys.sale(saleId) })
    queryClient.setQueryData(vehicleStockKeys.sale(saleId), sale)
    void queryClient.invalidateQueries({ queryKey: vehicleKeys.all })
  }
}

export function useChangeVehicleSaleLine(saleId: string) {
  return useMutation({
    mutationKey: [...vehicleStockKeys.all, 'sale', 'line'],
    mutationFn: (change: VehicleSaleLineChange) => requestVehicleSaleLine(saleId, change),
    onSuccess: useStoreWrittenSale(saleId),
  })
}

export type VehicleSaleAccessory = components['schemas']['VehicleSaleAccessoryDto']

/** Articles of the parts store with free stock and the gross price for this sale's buyer. */
export function useVehicleSaleAccessories(saleId: string, search: string) {
  return useQuery({
    queryKey: vehicleStockKeys.saleAccessories(saleId, search),
    queryFn: async () => {
      const response = await fetchWithAuth(`/api/vehicle-sales/${saleId}/accessories?search=${encodeURIComponent(search)}`)
      if (!response.ok) await parseError(response, 'Failed to load the articles')
      return response.json() as Promise<VehicleSaleAccessory[]>
    },
    enabled: saleId !== '' && search !== '',
  })
}

/** Puts the accessories and fitting of the sale on the car's internal order; the answer is the sale. */
export function useCreateVehicleSaleInternalOrder(saleId: string) {
  return useMutation({
    mutationKey: [...vehicleStockKeys.all, 'sale', 'internal-order'],
    mutationFn: async (input: components['schemas']['CreateVehicleSaleInternalOrderDto']) => {
      const response = await fetchWithAuth(`/api/vehicle-sales/${saleId}/internal-order`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input),
      })
      if (!response.ok) await parseError(response, 'Failed to create the internal order')
      return response.json() as Promise<VehicleSale>
    },
    onSuccess: useStoreWrittenSale(saleId),
  })
}

export type VehicleSaleReversalStatus = components['schemas']['VehicleSaleReversalStatusDto']

/** What happens to the traded-in car when a sale is taken back (AUT-4418). */
export type VehicleSaleTradeInChoice = NonNullable<components['schemas']['ReverseVehicleSaleDto']['trade_in']>

/** Whether a sale may be taken back into stock after a full credit note (AUT-2946). */
export function useVehicleSaleReversal(saleId: string | null | undefined, enabled = true) {
  return useQuery<VehicleSaleReversalStatus>({
    queryKey: vehicleStockKeys.saleReversal(saleId ?? ''),
    queryFn: async () => {
      const response = await fetchWithAuth(`/api/vehicle-sales/${saleId}/reversal`)
      if (!response.ok) await throwHttpError(response)
      return response.json() as Promise<VehicleSaleReversalStatus>
    },
    enabled: enabled && !!saleId,
  })
}

export function useReverseVehicleSale() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: [...vehicleStockKeys.all, 'sale', 'reverse'],
    mutationFn: async ({ id, tradeIn }: { id: string; tradeIn?: VehicleSaleTradeInChoice }) => {
      const response = await fetchWithAuth(`/api/vehicle-sales/${id}/reverse`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ trade_in: tradeIn }),
      })
      if (!response.ok) await throwHttpError(response)
      return response.json() as Promise<VehicleSaleReversalStatus>
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: vehicleStockKeys.all })
      void queryClient.invalidateQueries({ queryKey: vehicleKeys.all })
      void queryClient.invalidateQueries({ queryKey: vehicleGewaehrleistungKeys.all })
      refreshReceivables(queryClient)
    },
  })
}

/** What the invoice confirmation showed; the server refuses to invoice a draft that differs (AUT-4398). */
export type ConfirmedVehicleSale = components['schemas']['ConfirmedVehicleSaleDto']

export function useFinalizeVehicleSale() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: [...vehicleStockKeys.all, 'sale', 'finalize'],
    mutationFn: async ({ id, confirmed, keepPartyIds }: { id: string; confirmed: ConfirmedVehicleSale; keepPartyIds?: string[] }) => {
      const response = await fetchWithAuth(`/api/vehicle-sales/${id}/finalize`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirmed, ...(keepPartyIds?.length && { keep_party_ids: keepPartyIds }) }),
      })
      if (!response.ok) await parseError(response, 'Failed to finalize vehicle sale')
      return response.json() as Promise<VehicleSale>
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: vehicleStockKeys.all })
      void queryClient.invalidateQueries({ queryKey: vehicleKeys.all })
      void queryClient.invalidateQueries({ queryKey: vehicleGewaehrleistungKeys.all })
    },
  })
}

export type CorrectVehicleSaleWarranty = components['schemas']['CorrectGewaehrleistungSnapshotDto']

/** Records the handover or corrects the warranty facts of an invoiced sale; the server audits the reason. */
export function useCorrectVehicleSaleWarranty() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: [...vehicleStockKeys.all, 'sale', 'gewaehrleistung-correction'],
    mutationFn: async ({ id, data }: { id: string; data: CorrectVehicleSaleWarranty }) => {
      const response = await fetchWithAuth(`/api/vehicle-sales/${id}/gewaehrleistung-correction`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      })
      if (!response.ok) await parseError(response, 'Failed to correct warranty data')
      return response.json() as Promise<VehicleSale>
    },
    // Awaited, so the page that remounts afterwards reads the refetched sale.
    onSuccess: () =>
      Promise.all(
        [vehicleStockKeys.all, vehicleKeys.all, vehicleGewaehrleistungKeys.all].map((queryKey) =>
          queryClient.invalidateQueries({ queryKey }),
        ),
      ),
  })
}

export function useUpsertVehicleSaleTradeIn() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: [...vehicleStockKeys.all, 'sale', 'trade-in', 'upsert'],
    mutationFn: async ({ id, data }: { id: string; data: VehicleSaleTradeInInput }) => {
      const response = await fetchWithAuth(`/api/vehicle-sales/${id}/trade-in`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      })
      if (!response.ok) await parseError(response, 'Failed to save trade-in')
      return response.json() as Promise<VehicleSale>
    },
    onSuccess: (sale) => {
      queryClient.setQueryData(vehicleStockKeys.sale(sale.id), sale)
      void queryClient.invalidateQueries({ queryKey: vehicleStockKeys.sale(sale.id) })
      void queryClient.invalidateQueries({ queryKey: vehicleStockKeys.all })
    },
  })
}

export function useRemoveVehicleSaleTradeIn() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: [...vehicleStockKeys.all, 'sale', 'trade-in', 'remove'],
    mutationFn: async (id: string) => {
      const response = await fetchWithAuth(`/api/vehicle-sales/${id}/trade-in`, {
        method: 'DELETE',
      })
      if (!response.ok) await parseError(response, 'Failed to remove trade-in')
      return response.json() as Promise<VehicleSale>
    },
    onSuccess: (sale) => {
      queryClient.setQueryData(vehicleStockKeys.sale(sale.id), sale)
      void queryClient.invalidateQueries({ queryKey: vehicleStockKeys.sale(sale.id) })
      void queryClient.invalidateQueries({ queryKey: vehicleStockKeys.all })
    },
  })
}

/** Base path for vehicle sales. The Kaufvertrag PDF lives at `{base}/{id}/kaufvertrag/pdf`. */
export const VEHICLE_SALES_API = '/api/vehicle-sales'

/** Read while polling so a failed background generation stops the wait early. */
export async function fetchVehicleSaleKaufvertragGenerationError(saleId: string): Promise<string | null> {
  const response = await fetchWithAuth(`${VEHICLE_SALES_API}/${saleId}`)
  if (!response.ok) return null
  const sale = (await response.json()) as Pick<VehicleSale, 'kaufvertrag_generation_error'>
  return sale.kaufvertrag_generation_error ?? null
}
