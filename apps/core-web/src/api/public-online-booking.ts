import { resolveApiUrl } from '@/api/client'
import type { components } from '@/api/generated/openapi'

/**
 * Public, unauthenticated API of the booking page (ADR-0041 §3). It must not use fetchWithAuth: the page renders
 * outside AuthProvider, sends no cookies and keeps the slug as its only identifier.
 */

type Schemas = components['schemas']
export type PublicBookingProfile = Schemas['PublicSiteProfileDto']
export type PublicBookingSlots = Schemas['PublicSlotsResponseDto']
export type PublicBookingSlot = Schemas['PublicSlotDto']
export type PublicBookingAltchaChallenge = Schemas['AltchaChallengeResponseDto']
export type PublicBookingSubmitBody = Schemas['SubmitBookingRequestDto']
export type PublicBookingHold = Schemas['BookingHoldResponseDto']

export type PublicBookingFieldIssue = { field: string; code: string }

/** A failed public call. `status` is 0 when the request never reached the server. */
export class PublicBookingError extends Error {
  readonly status: number
  readonly code: string | null

  /** The fields a 400 rejected (`field_issues`); empty for every other failure. */
  readonly fieldIssues: PublicBookingFieldIssue[]

  constructor(status: number, code: string | null, fieldIssues: PublicBookingFieldIssue[] = []) {
    super(code ?? `HTTP ${status}`)
    this.name = 'PublicBookingError'
    this.status = status
    this.code = code
    this.fieldIssues = fieldIssues
  }
}

function fieldIssuesOf(value: unknown): PublicBookingFieldIssue[] {
  if (!Array.isArray(value)) return []
  return value.filter(
    (row): row is PublicBookingFieldIssue => typeof row?.field === 'string' && typeof row?.code === 'string',
  )
}

const NO_SIDE_CHANNEL_INIT: RequestInit = {
  credentials: 'omit',
  referrerPolicy: 'no-referrer',
  cache: 'no-store',
}

function bookingUrl(slug: string, suffix = ''): string {
  return String(resolveApiUrl(`/api/public/online-booking/${encodeURIComponent(slug)}${suffix}`))
}

async function request<T>(url: string, init: RequestInit = {}): Promise<T> {
  let response: Response
  try {
    response = await fetch(url, { ...NO_SIDE_CHANNEL_INIT, ...init })
  } catch {
    throw new PublicBookingError(0, null)
  }
  if (!response.ok) {
    const payload = (await response.json().catch(() => ({}))) as {
      code?: unknown
      field_issues?: unknown
    }
    const code = typeof payload.code === 'string' ? payload.code : null
    throw new PublicBookingError(response.status, code, fieldIssuesOf(payload.field_issues))
  }
  if (response.status === 204) return undefined as T
  return (await response.json()) as T
}

function postJson<T>(url: string, body: unknown, headers: Record<string, string> = {}): Promise<T> {
  return request<T>(url, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      ...headers,
    },
    body: JSON.stringify(body),
  })
}

export function fetchBookingProfile(slug: string, signal?: AbortSignal): Promise<PublicBookingProfile> {
  return request(bookingUrl(slug), {
    headers: { Accept: 'application/json' },
    signal,
  })
}

export function fetchBookingSlots(
  slug: string,
  query: { appointmentTypeId: string; from: string; to: string },
  signal?: AbortSignal,
): Promise<PublicBookingSlots> {
  const params = new URLSearchParams(query)
  return request(bookingUrl(slug, `/slots?${params.toString()}`), {
    headers: { Accept: 'application/json' },
    signal,
  })
}

export function fetchAltchaChallenge(slug: string): Promise<PublicBookingAltchaChallenge> {
  return request(bookingUrl(slug, '/altcha-challenge'), {
    headers: { Accept: 'application/json' },
  })
}

export function submitBookingRequest(slug: string, body: PublicBookingSubmitBody): Promise<{ requestId: string }> {
  return postJson(bookingUrl(slug, '/requests'), body)
}

export function verifyBookingRequest(
  slug: string,
  requestId: string,
  body: { code: string; slotStartAt: string },
  idempotencyKey: string,
): Promise<PublicBookingHold> {
  return postJson(bookingUrl(slug, `/requests/${encodeURIComponent(requestId)}/verify`), body, {
    'Idempotency-Key': idempotencyKey,
  })
}

export async function resendBookingCode(slug: string, requestId: string): Promise<void> {
  await request<void>(bookingUrl(slug, `/requests/${encodeURIComponent(requestId)}/resend-code`), {
    method: 'POST',
    headers: { Accept: 'application/json' },
  })
}
