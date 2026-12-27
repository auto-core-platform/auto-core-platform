import { useCallback, useEffect, useMemo, useRef } from 'react'
import { useSearchParams } from 'react-router-dom'
import { yearToDateInputRange } from '@/lib/date-utils'
import { VEHICLE_STOCK_REPORT_AGE_BUCKETS, type VehicleStockReportTab } from '@/features/actions/vehicle-stock-reports-actions'

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const ROLES = ['USED', 'NEW', 'DEMO']
const STATUSES = ['IN_STOCK', 'RESERVED', 'IN_PREP']

function oneOf(value: string | null, allowed: string[]) {
  return value !== null && allowed.includes(value) ? value : 'ALL'
}

/** A salesperson id from the URL, or `ALL` for anything else. */
function sellerOrAll(value: string | null) {
  return value !== null && UUID_PATTERN.test(value) ? value : 'ALL'
}

function dateOr(value: string | null, fallback: string) {
  return value !== null && DATE_PATTERN.test(value) ? value : fallback
}

export interface VehicleStockReportsUrlState {
  tab: VehicleStockReportTab
  bucket: string
  inventoryRole: string
  stockStatus: string
  /** `true` lists only vehicles without a cost basis, else `ALL`. */
  missingCost: string
  /** Stichtag of the age report (`YYYY-MM-DD`); empty means today. */
  asOf: string
  page: number
  from: string
  to: string
  /** Salesperson (employee id) of the margin report; `ALL` for every seller. */
  seller: string
  /** Raw `field:direction` sort and plate/VIN/make search term of the report (AUT-1726); empty means default order / no search. */
  sort: string
  q: string
}

export type VehicleStockReportsUrlPatch = Partial<VehicleStockReportsUrlState>

const PARAM_KEYS: Record<keyof VehicleStockReportsUrlState, string> = {
  tab: 'tab', bucket: 'bucket', inventoryRole: 'inventory_role', stockStatus: 'stock_status', missingCost: 'missing_cost', asOf: 'as_of', page: 'page', from: 'from', to: 'to', seller: 'seller', sort: 'sort', q: 'q',
}

function applyPatch(current: URLSearchParams, patch: VehicleStockReportsUrlPatch) {
  const next = new URLSearchParams(current)
  for (const [key, value] of Object.entries(patch)) {
    const param = PARAM_KEYS[key as keyof VehicleStockReportsUrlState]
    const isDefault = value === 'ALL' || value === 'age' || value === 1 || value === ''
    if (isDefault || value === undefined) next.delete(param)
    else next.set(param, String(value))
  }
  return next
}

/** Report view state lives in the URL (replace, not push) so Back, reload and shared links keep it. */
export function useVehicleStockReportsUrlState() {
  const [searchParams, setSearchParams] = useSearchParams()
  const defaults = useMemo(() => yearToDateInputRange(), [])
  const rawPage = Number(searchParams.get('page'))

  const state: VehicleStockReportsUrlState = {
    tab: searchParams.get('tab') === 'margin' ? 'margin' : 'age',
    bucket: oneOf(searchParams.get('bucket'), [...VEHICLE_STOCK_REPORT_AGE_BUCKETS]),
    inventoryRole: oneOf(searchParams.get('inventory_role'), ROLES),
    stockStatus: oneOf(searchParams.get('stock_status'), STATUSES),
    missingCost: oneOf(searchParams.get('missing_cost'), ['true']),
    asOf: dateOr(searchParams.get('as_of'), ''),
    page: Number.isInteger(rawPage) && rawPage > 0 ? rawPage : 1,
    from: dateOr(searchParams.get('from'), defaults.from),
    to: dateOr(searchParams.get('to'), defaults.to),
    seller: sellerOrAll(searchParams.get('seller')),
    sort: searchParams.get('sort') ?? '',
    q: searchParams.get('q') ?? '',
  }

  // setSearchParams(fn) works on the params of the render it was created in. A one-shot `?action=` link removes
  // its param in the same tick as the action runs, so such a write waits until that param is gone (or a short
  // fallback fires for an id nobody handles) and then reads the latest params.
  const latestRef = useRef(searchParams)
  const pendingRef = useRef<VehicleStockReportsUrlPatch | null>(null)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const hasPendingAction = searchParams.has('action')

  const flush = useCallback(() => {
    const patch = pendingRef.current
    if (!patch) return
    pendingRef.current = null
    setSearchParams(applyPatch(latestRef.current, patch), { replace: true })
  }, [setSearchParams])

  useEffect(() => {
    latestRef.current = searchParams
    if (!searchParams.has('action')) flush()
  }, [searchParams, flush])

  useEffect(() => () => {
    if (timerRef.current) clearTimeout(timerRef.current)
    pendingRef.current = null
  }, [])

  const update = useCallback((patch: VehicleStockReportsUrlPatch) => {
    if (hasPendingAction) {
      pendingRef.current = { ...pendingRef.current, ...patch }
      if (timerRef.current) clearTimeout(timerRef.current)
      timerRef.current = setTimeout(flush, 100)
    } else {
      setSearchParams(applyPatch(latestRef.current, patch), { replace: true })
    }
  }, [setSearchParams, hasPendingAction, flush])

  return { state, update }
}
