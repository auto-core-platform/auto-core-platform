import {
  getApiErrorBody,
  getErrorMessage,
  normalizeApiError,
} from '@/api/api-error'
import { wireCodeForHttpStatus } from '@/api/http-status-fallback-codes'
export { getErrorMessage }

export const VEHICLE_HAS_ACTIVE_ORDER_CODE = 'VEHICLE_HAS_ACTIVE_ORDER'
export const ONLINE_BOOKING_REQUEST_ACCEPTED_CODE = 'ONLINE_BOOKING_REQUEST_ACCEPTED'

type ApiErrorLike = {
  message?: string | string[]
  name?: string
  status?: number
  eventId?: string
  data?: ReturnType<typeof getApiErrorBody>
  response?: {
    status?: number
    data?: ReturnType<typeof getApiErrorBody>
  }
}

function isObjectLike(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

/** The server's error body, from an axios-style `response.data` or a `data` field. */
export function getErrorBody(error: unknown) {
  return getApiErrorBody(error)
}

export function getErrorCode(error: unknown): string | undefined {
  return resolveWireErrorCode(error) ?? undefined
}

/** The booking day is closed for this user: locked for everyone, or its month is in closing (AUT-4900). */
export function isFiscalPeriodClosed(error: unknown): boolean {
  const code = getErrorCode(error)
  return code === 'FISCAL_PERIOD_LOCKED' || code === 'FISCAL_PERIOD_IN_CLOSING'
}

/** Message of an error; a fiscal-lock rejection gets the caller's own next step appended (AUT-2878). */
export function getLockAwareErrorMessage(
  error: unknown,
  fallbackMessage: string,
  lockedHint: string,
  resolveBaseMessage: (err: unknown, fallback: string) => string = getErrorMessage,
): string {
  const message = resolveBaseMessage(error, fallbackMessage)
  return isFiscalPeriodClosed(error) ? `${message} ${lockedHint}` : message
}

export function resolveWireErrorCode(error: unknown): string | null {
  const body = getApiErrorBody(error)
  if (typeof body?.code === 'string' && body.code.length > 0) {
    return body.code
  }
  const status = getErrorStatus(error)
  if (status !== null) {
    return wireCodeForHttpStatus(status)
  }
  return null
}

/** A 403 gets the permission copy; any other failure keeps the caller's own, more specific text. */
export function getPermissionAwareErrorMessage(error: unknown, fallbackMessage: string): string {
  return getErrorStatus(error) === 403 ? getErrorMessage(error, fallbackMessage) : fallbackMessage
}

export function getErrorStatus(error: unknown): number | null {
  if (!isObjectLike(error)) {
    return null
  }

  const apiError = error as ApiErrorLike
  const normalized = normalizeApiError(error)
  return (
    normalized?.status ??
    apiError.response?.status ??
    apiError.status ??
    null
  )
}

export function isAbortError(error: unknown): boolean {
  if (!isObjectLike(error)) {
    return false
  }

  const apiError = error as ApiErrorLike
  return apiError.name === 'AbortError'
}

/**
 * Creates an Error instance with an attached `.status` property so callers
 * can detect specific HTTP error codes (e.g. 409 Conflict) without parsing
 * the message string.
 */
export type HttpError = Error & {
  status: number
  data?: ReturnType<typeof getApiErrorBody>
  response?: {
    status: number
    data?: ReturnType<typeof getApiErrorBody>
  }
}

export function getHttpErrorStatus(error: unknown): number | null {
  if (!isObjectLike(error)) {
    return null
  }
  const status = error.status
  if (typeof status === 'number') {
    return status
  }
  const response = error.response
  if (isObjectLike(response) && typeof response.status === 'number') {
    return response.status
  }
  return null
}

export function createHttpError(
  message: string,
  status: number,
  body?: ReturnType<typeof getApiErrorBody>,
): HttpError {
  const err = new Error(message) as HttpError
  err.status = status
  if (body !== undefined) {
    err.data = body
    err.response = { status, data: body }
  }
  return err
}

/** Reads structured API errors from a Response and translates known codes, or returns the fallback message. Never leaks raw backend message text. */
export async function getErrorMessageFromResponse(
  response: Response,
  fallbackMessage: string,
): Promise<string> {
  const data = (await response.json().catch(() => undefined)) as
    | ReturnType<typeof getApiErrorBody>
    | undefined
  const synthetic = {
    response: {
      status: response.status,
      data,
    },
  }
  return getErrorMessage(synthetic, fallbackMessage)
}

/** Reads structured API errors and returns an HttpError with `.status` and `.data`/`.response` attached (no backend message text). */
export async function parseHttpError(
  response: Response,
  fallback?: string,
): Promise<HttpError> {
  const data = (await response.json().catch(() => undefined)) as
    | ReturnType<typeof getApiErrorBody>
    | undefined
  const synthetic = {
    response: {
      status: response.status,
      data,
    },
  }
  const message = getErrorMessage(synthetic, fallback)
  return createHttpError(message, response.status, data)
}

/** Reads structured API errors and throws with `.status` attached (no backend message text). */
export async function throwHttpError(
  response: Response,
  fallback?: string,
): Promise<never> {
  throw await parseHttpError(response, fallback)
}
