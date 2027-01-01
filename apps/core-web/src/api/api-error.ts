import { i18n } from '@/lib/i18n'
import { formatCurrency, formatDayMonth, formatIsoDateOnlyLocalized, formatMonthName, formatNumber, formatQuantityLocalized } from '@/lib/format'
import { wireCodeForHttpStatus } from './http-status-fallback-codes'
import { fetchWithAuth } from "./client";
import { isRequestTimeoutError } from './request-timeout'
import {
  PUBLIC_API_ERROR_CODE_PARAMS,
  type PublicApiErrorCode,
} from '@/api/generated/public-error-codes'

export type ApiErrorViolation = {
  field: string
  code?: string
}

export type NormalizedApiError = {
  status: number | null
  code: string | null
  params: Record<string, string>
  violations: ApiErrorViolation[]
  requestId: string | null
  eventId: string | null
}

export type ApiErrorBody = {
  statusCode?: number
  message?: string | string[]
  code?: string
  params?: Record<string, unknown>
  orderId?: string
  orderNumber?: string
  eventId?: string
  requestId?: string
  field_issues?: ApiErrorViolation[]
  /** Server-forwarded, allowlisted interpolation values for the wire code. */
  [extra: string]: unknown
}

type ApiErrorCarrier = {
  message?: string | string[]
  name?: string
  status?: number
  eventId?: string
  data?: ApiErrorBody
  response?: {
    status?: number
    data?: ApiErrorBody
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function dropUndefined(
  values: Record<string, string | undefined> | undefined,
): Record<string, string> {
  const kept: Record<string, string> = {}
  for (const [key, value] of Object.entries(values ?? {})) {
    if (value !== undefined) kept[key] = value
  }
  return kept
}

export function getApiErrorBody(error: unknown): ApiErrorBody | undefined {
  if (!isRecord(error)) {
    return undefined
  }
  const carrier = error as ApiErrorCarrier
  return carrier.response?.data ?? carrier.data
}

/** Strings pass through; numbers and booleans are sent by the API as JSON values (AUT-2584). */
function paramText(value: unknown): string | undefined {
  if (typeof value === 'string') return value
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  if (typeof value === 'boolean') return String(value)
  return undefined
}

function pickAllowedParams(
  code: string,
  body: ApiErrorBody,
): Record<string, string> {
  const allowed =
    PUBLIC_API_ERROR_CODE_PARAMS[code as PublicApiErrorCode] ?? []
  const params: Record<string, string> = {}

  if (isRecord(body.params)) {
    for (const key of allowed) {
      const value = paramText(body.params[key])
      if (value !== undefined) params[key] = value
    }
  }

  for (const key of allowed) {
    if (params[key] !== undefined) continue
    const topLevel = paramText(body[key as keyof ApiErrorBody])
    if (topLevel !== undefined) params[key] = topLevel
  }

  return formatMoneyParams(formatNumericParams({ ...params, ...closingParams(code, params.lockDay) }))
}

/** AUT-4901: a month in closing is named with its month and the first day after it, not with a lock date. */
function closingParams(code: string, lockDay: string | undefined): Record<string, string> {
  if (code !== 'FISCAL_PERIOD_IN_CLOSING' || !lockDay || !/^\d{4}-\d{2}-\d{2}$/.test(lockDay)) return {}
  // Not `addLocalDays`: its module is not in the startup bundle, this one is.
  const nextDay = new Date(Date.parse(`${lockDay}T00:00:00.000Z`) + 86_400_000).toISOString()
  return {
    month: formatMonthName(lockDay, i18n.language),
    firstOpenDay: formatDayMonth(nextDay, i18n.language),
  }
}

/** Odometer limits arrive as plain digit strings; show them with the UI thousand separator. */
const NUMBER_PARAMS = ['minOdometer', 'maxOdometer', 'drivenKm']

/** Numeric limits: whole numbers stay plain ("max. 99999"), decimals follow the UI language ("99.999,99" / "99,999.99"). */
const LIMIT_PARAMS = ['min', 'max', 'maxMiB', 'quantity']

/** Amounts ("15759.36") that come with their `currency`; shown like every other price. */
const MONEY_PARAMS = ['totalAmount', 'totalCredit', 'limit', 'used', 'documentAmount']

function formatMoneyParams(params: Record<string, string>): Record<string, string> {
  const { currency } = params
  if (!currency || !/^[A-Z]{3}$/.test(currency)) return params
  for (const key of MONEY_PARAMS) {
    if (params[key]) params[key] = formatCurrency(params[key], currency)
  }
  return params
}

function formatNumericParams(params: Record<string, string>): Record<string, string> {
  for (const key of NUMBER_PARAMS) {
    const value = params[key]
    if (value && /^\d+$/.test(value)) params[key] = formatNumber(Number(value))
  }
  const lockDay = params.lockDay
  if (lockDay && /^\d{4}-\d{2}-\d{2}$/.test(lockDay)) params.lockDay = formatIsoDateOnlyLocalized(lockDay, i18n.language)
  const conflictDay = params.conflictingEffectiveFrom
  if (conflictDay && /^\d{4}-\d{2}-\d{2}$/.test(conflictDay)) {
    params.conflictingEffectiveFrom = formatIsoDateOnlyLocalized(conflictDay, i18n.language)
  }
  for (const key of LIMIT_PARAMS) {
    const value = params[key]
    if (value && /^-?\d+\.\d+$/.test(value)) params[key] = formatQuantityLocalized(value, i18n.language)
  }
  return params
}

export function normalizeApiError(error: unknown): NormalizedApiError | null {
  const body = getApiErrorBody(error)
  if (!body && isRecord(error)) {
    const carrier = error as ApiErrorCarrier
    const status = carrier.response?.status ?? carrier.status ?? null
    if (status === null) {
      return null
    }
    return {
      status,
      code: null,
      params: {},
      violations: [],
      requestId: null,
      eventId: carrier.eventId ?? null,
    }
  }

  if (!body) {
    return null
  }

  const carrier = isRecord(error) ? (error as ApiErrorCarrier) : undefined
  const status =
    carrier?.response?.status ??
    carrier?.status ??
    body.statusCode ??
    null
  const code = typeof body.code === 'string' ? body.code : null
  const params = code ? pickAllowedParams(code, body) : {}
  const violations = Array.isArray(body.field_issues)
    ? body.field_issues
        .filter((row) => row && typeof row.field === 'string')
        .map((row) => ({
          field: row.field,
          code: typeof row.code === 'string' ? row.code : undefined,
        }))
    : []

  return {
    status,
    code,
    params,
    violations,
    requestId: typeof body.requestId === "string" ? body.requestId : null,
    eventId:
      typeof body.eventId === "string"
        ? body.eventId
        : (carrier?.eventId ?? null),
  };
}

function appendSupportReference(
  message: string,
  normalized: NormalizedApiError | null,
  eventId?: string,
): string {
  const supportEventId = normalized?.eventId || eventId
  if (normalized?.status != null && normalized.status >= 500) {
    const reference = normalized.requestId || supportEventId
    return reference && !message.includes('(ref: ') ? `${message} (ref: ${reference})` : message
  }
  return supportEventId && !message.includes('(Error ID: ')
    ? `${message} (Error ID: ${supportEventId})`
    : message
}

/** AUT-2907: lock codes name the lock date when the API sends it, a month in closing its month; the plain text has no placeholder. */
function lockedOnText(code: string, params: Record<string, string> = {}): string {
  const named = code === 'FISCAL_PERIOD_IN_CLOSING' ? params.month : params.lockDay
  return named ? i18n.t(`errors:lockedOn.${code}`, { defaultValue: '', ...params }) : ''
}

function translateErrorCode(
  code: string,
  params?: Record<string, string>,
  interpolate?: Record<string, string | undefined>,
): string {
  const dated = lockedOnText(code, params)
  if (dated) return dated
  // AUT-4866: a tax-free invoice names its tax case; "0 %" alone does not say which row is missing.
  const taxCase = code === 'ACCOUNTING_MAPPING_INCOMPLETE' && params?.taxCase
  const named = taxCase ? i18n.t(`errors:taxCaseAccountMissing.${taxCase}`, { defaultValue: '' }) : ''
  if (named) return named
  return i18n.t(`errors:codes.${code}`, {
    defaultValue: '',
    ...params,
    ...dropUndefined(interpolate),
  })
}

/** Text for a `field_issues` code: a domain code (`errors:codes`) or a generic issue code such as `required` (`errors:issues`, AUT-2477). */
export function getFieldIssueMessage(code: string, params?: Record<string, string>): string {
  return i18n.t(`errors:codes.${code}`, { defaultValue: '', ...params }) || i18n.t(`errors:issues.${code}`, { defaultValue: '' })
}

/** Client-side validation failure: carries an already translated text that getErrorMessage returns as is. */
export class ClientValidationError extends Error {
  readonly userMessage: string
  readonly field?: 'name'

  constructor(userMessage: string, field?: 'name') {
    super(userMessage)
    this.name = 'ClientValidationError'
    this.userMessage = userMessage
    this.field = field
  }
}

/** Translates structured API errors without displaying the server's diagnostic text. */
export function getErrorMessage(
  error: unknown,
  fallbackMessage?: string,
  interpolate?: Record<string, string | undefined>,
): string {
  if (error instanceof ClientValidationError) return error.userMessage
  if (isRequestTimeoutError(error)) return i18n.t('errors:generic.requestTimeout')
  const normalized = normalizeApiError(error)
  const code = normalized?.code
  const domainCopy = normalized?.code
    ? translateErrorCode(normalized.code, normalized.params, interpolate)
    : ''
  const status = normalized?.status
  const statusCopy = !domainCopy && (!code || !fallbackMessage) && status != null
    ? translateErrorCode(wireCodeForHttpStatus(status), undefined, interpolate)
    : ''
  const eventId = isRecord(error) && typeof error.eventId === 'string' ? error.eventId : undefined

  return appendSupportReference(
    domainCopy || statusCopy || fallbackMessage || i18n.t('errors:generic.unexpected'),
    normalized,
    eventId,
  )
}

/** Translates domain codes and uses generic copy when the domain code is missing or unknown. */
export function translateApiError(
  error: unknown,
  fallbackKey: 'errors:generic.unexpected' = 'errors:generic.unexpected',
  interpolate?: Record<string, string | undefined>,
): string {
  const normalized = normalizeApiError(error)
  const translated = normalized?.code
    ? translateErrorCode(normalized.code, normalized.params, interpolate)
    : ''
  return appendSupportReference(translated || i18n.t(fallbackKey), normalized)
}

export async function fetchJsonWithAuth<T>(
  input: RequestInfo | URL,
  fallbackMessage: string,
  init?: RequestInit,
  send: typeof fetchWithAuth = fetchWithAuth,
): Promise<T> {
  const response = await (init === undefined ? send(input) : send(input, init));
  if (!response.ok) {
    const data = (await response.json().catch(() => undefined)) as ApiErrorBody | undefined
    const error = { status: response.status, data }
    throw Object.assign(new Error(getErrorMessage(error, fallbackMessage)), error)
  }
  if (response.status === 204 || response.status === 205) {
    return undefined as T
  }
  if (response.headers?.get('content-length') === '0') {
    return undefined as T
  }
  if (typeof response.text === 'function') {
    const text = await response.text()
    if (!text) return undefined as T
    return JSON.parse(text) as T
  }
  return response.json() as Promise<T>;
}

/**
 * The fields a 400 names. The API lists each failed field in `field_issues` (AUT-2477); the legacy validator
 * `message[]` ("<field> <rule text>", English, never shown) is only a fallback for older answers.
 */
export function getBadRequestFields(error: unknown): string[] {
  const fromIssues = normalizeApiError(error)?.violations.map((violation) => violation.field) ?? []
  if (fromIssues.length > 0) return [...new Set(fromIssues)]
  const body = getApiErrorBody(error)
  if (!body || !Array.isArray(body.message)) return []
  const fields = body.message
    .map((entry) => (typeof entry === 'string' ? /^([A-Za-z_][\w.]*) /.exec(entry)?.[1] : undefined))
    .filter((field): field is string => Boolean(field))
  return [...new Set(fields)]
}

/** Throws an error that carries the status and body of a failed response, so callers can read what the API refused. */
export async function throwApiResponseError(response: Response, message: string): Promise<never> {
  const data = (await response.json().catch(() => undefined)) as ApiErrorBody | undefined
  throw Object.assign(new Error(message), { status: response.status, data })
}
