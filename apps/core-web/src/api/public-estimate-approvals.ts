import { resolveApiUrl } from '@/api/client'
import type { components } from '@/api/generated/openapi'

/**
 * Public, unauthenticated API for the estimate approval link. It must not use fetchWithAuth:
 * the page renders outside AuthProvider, and the link token is the only credential.
 */

export type PublicEstimateDecisionRequest = components['schemas']['PublicEstimateDecisionDto']

export interface PublicEstimateTaxBucket {
  rate: string
  net: string
  tax: string
  gross: string
}

export interface PublicEstimateView {
  document: {
    /** AUT-3884: the customer's preferred language, frozen at send. */
    language?: 'de' | 'en'
    estimate_number: string
    version: number
    issued_at: string
    valid_from: string
    valid_until: string
    validity_days: number
    free_of_charge: boolean
    price_display: 'GROSS' | 'NET_WITH_VAT'
  }
  seller: {
    name: string
    address_street: string | null
    address_zip: string | null
    address_city: string | null
    country_iso: string
    vat_id: string | null
    tax_number: string | null
    phone?: string | null
  }
  customer: {
    type: string
    company_name: string | null
    first_name: string
    last_name: string
    address_street: string | null
    address_zip: string | null
    address_city: string | null
    address_country: string | null
    vat_id: string | null
  }
  vehicle: {
    make: string
    model: string
    plate: string | null
    vin: string | null
    year: number | null
  }
  order: {
    order_number: string
    odometer: number | null
  }
  /** AUT-3886: tasks of the estimate; optional ones can be declined one by one. */
  tasks?: Array<{ key: string; title: string; mandatory: boolean }>
  /** AUT-3886: tasks declined in the recorded answer. */
  declined_task_keys?: string[]
  lines: Array<{
    /** AUT-3886: the task of the line; absent on the surcharge line. */
    task_key?: string
    type: string
    item_no: string
    description: string
    quantity: string
    unit_price: string
    tax_rate: string
    net: string
    tax: string
    gross: string
    /** AUT-4352: a labor line at a fixed price; its quantity is not hours. */
    is_fixed_price?: boolean
    is_free_of_charge?: boolean
    /** AUT-3889: the line's discount; the percent only for a percent discount. */
    discount_percent?: string
    discount_amount?: string
  }>
  totals: {
    total_net: string
    total_tax: string
    total_gross: string
    /** Present when the shown line grosses differ from the total (AUT-2528): shown as its own row. */
    rounding_amount?: string
    tax_breakdown: PublicEstimateTaxBucket[]
  }
  legal: {
    text_version: string
    text_sha256: string
    paragraphs: string[]
  }
  /** English translation of `legal`; null or absent for estimates sent before AUT-3884. */
  legal_en?: PublicEstimateView['legal'] | null
  tyre_report: PublicTyreReportView | null
  /** Null while the estimate can still be decided; otherwise the recorded answer of this link. */
  decision: PublicEstimateDecisionResult | null
  /** False for a private customer who was never in the shop: no online order (AUT-3885). */
  online_order_available: boolean
  /** AUT-4239: withdrawal information to show before a private customer's remote order; otherwise null. */
  distance_contract?: PublicDistanceContractTerms | null
  /** AUT-4239: a decided link that concluded a distance contract. */
  has_distance_contract?: boolean
  /** The workshop's phone, or null; without it the page shows no call button. */
  workshop_phone?: string | null
}

/** Server-provided, versioned legal texts; the web app never words them itself. */
export interface PublicWithdrawalTexts {
  information: string[]
  instruction: string[]
  modelForm: string[]
  earlyStartConsent: string
}

export interface PublicDistanceContractTerms {
  /** Sent back with the order, so the server knows which texts were shown. */
  text_sha256: string
  de: PublicWithdrawalTexts
  en: PublicWithdrawalTexts | null
}

export interface PublicWithdrawal {
  /** First instant after the withdrawal period. */
  ends_at: string
  open: boolean
  withdrawn_at: string | null
  receipt_email: boolean
  order_number: string
  plate: string | null
  customer_name: string
  /** Masked; null when no receipt can be mailed. */
  receipt_address: string | null
}

export type PublicEstimateDeclineReason = NonNullable<PublicEstimateDecisionRequest['decline_reason']>

type TyreWheelDto = components['schemas']['TyreWheelResponseDto']
type TyreMeasurementDto = components['schemas']['TyreMeasurementResponseDto']

export interface PublicTyreWheelView {
  position: TyreWheelDto['position']
  tread_inner_mm: number | null
  tread_middle_mm: number
  tread_outer_mm: number | null
  brand: string | null
  model: string | null
  size: string | null
  dot: string | null
  season: TyreWheelDto['season']
  construction: TyreWheelDto['construction']
  winter_marking: TyreWheelDto['winterMarking']
  evaluation: TyreWheelDto['evaluation']
  has_photo: boolean
}

export interface PublicTyreReportView {
  measured_at: string
  country: string
  weight_class: TyreMeasurementDto['weightClass']
  weight_class_source: TyreMeasurementDto['weightClassSource']
  source: TyreMeasurementDto['source']
  worst_status: TyreMeasurementDto['worstStatus']
  wheels: PublicTyreWheelView[]
}

export interface PublicEstimateDecisionResult {
  decision: 'APPROVED' | 'DECLINED'
  decided_at: string
  /** Where the confirmation mail goes, or null when none was written. */
  confirmation_email?: string | null
}

/** A failed public call. `status` is 0 when the request never reached the server. */
export class PublicEstimateApprovalError extends Error {
  readonly status: number
  readonly code: string | null

  constructor(status: number, code: string | null, message: string) {
    super(message)
    this.name = 'PublicEstimateApprovalError'
    this.status = status
    this.code = code
  }
}

const NO_SIDE_CHANNEL_INIT: RequestInit = {
  credentials: 'omit',
  referrerPolicy: 'no-referrer',
  cache: 'no-store',
}

function approvalUrl(token: string): RequestInfo | URL {
  return resolveApiUrl(`/api/public/estimate-approvals/${encodeURIComponent(token)}`)
}

export function publicTyrePhotoUrl(token: string, position: PublicTyreWheelView['position']): string {
  return String(
    resolveApiUrl(
      `/api/public/estimate-approvals/${encodeURIComponent(token)}/tyre-photos/${encodeURIComponent(position)}`,
    ),
  )
}

async function send(url: RequestInfo | URL, init: RequestInit): Promise<Response> {
  let response: Response
  try {
    response = await fetch(url, { ...NO_SIDE_CHANNEL_INIT, ...init })
  } catch {
    throw new PublicEstimateApprovalError(0, null, 'Network error')
  }
  if (!response.ok) {
    const payload = (await response.json().catch(() => ({}))) as { code?: unknown }
    throw new PublicEstimateApprovalError(
      response.status,
      typeof payload.code === 'string' ? payload.code : null,
      '',
    )
  }
  return response
}

async function request<T>(token: string, init: RequestInit, path = ''): Promise<T> {
  const response = await send(`${String(approvalUrl(token))}${path}`, init)
  return (response.status === 204 ? undefined : await response.json()) as T
}

/** The archived PDF of a decided estimate. */
export async function fetchPublicEstimatePdf(token: string): Promise<Blob> {
  const url = resolveApiUrl(`/api/public/estimate-approvals/${encodeURIComponent(token)}/pdf`)
  const response = await send(url, { method: 'GET' })
  return response.blob()
}

export function fetchPublicEstimate(token: string, signal?: AbortSignal): Promise<PublicEstimateView> {
  return request<PublicEstimateView>(token, { method: 'GET', headers: { Accept: 'application/json' }, signal })
}

/** Works for expired and used links too, so the error page can still offer a call. */
export function fetchPublicEstimateContact(token: string, signal?: AbortSignal): Promise<{ phone: string | null }> {
  return request(token, { method: 'GET', headers: { Accept: 'application/json' }, signal }, '/contact')
}

export function askPublicEstimateQuestion(token: string, question: string): Promise<void> {
  return request(
    token,
    { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ question }) },
    '/questions',
  )
}

export function submitPublicEstimateDecision(
  token: string,
  body: PublicEstimateDecisionRequest,
): Promise<PublicEstimateDecisionResult> {
  return request<PublicEstimateDecisionResult>(token, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

export type PublicEstimateSelection = Pick<PublicEstimateView, 'lines' | 'totals'>

/** The amounts without the declined tasks, computed by the server. Records nothing. */
export function quotePublicEstimateSelection(token: string, declinedTaskKeys: string[]): Promise<PublicEstimateSelection> {
  return request<PublicEstimateSelection>(
    token,
    {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({ declined_task_keys: declinedTaskKeys }),
    },
    '/selection',
  )
}

/** Null when there is nothing to withdraw from. Works for expired and replaced links too. */
export async function fetchPublicEstimateWithdrawal(token: string, signal?: AbortSignal): Promise<PublicWithdrawal | null> {
  const status = await request<{ withdrawal?: PublicWithdrawal | null }>(
    token,
    { method: 'GET', headers: { Accept: 'application/json' }, signal },
    '/withdrawal',
  )
  return status.withdrawal ?? null
}

export async function submitPublicEstimateWithdrawal(token: string): Promise<PublicWithdrawal | null> {
  const status = await request<{ withdrawal?: PublicWithdrawal | null }>(
    token,
    { method: 'POST', headers: { Accept: 'application/json' } },
    '/withdrawal',
  )
  return status.withdrawal ?? null
}
