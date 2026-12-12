import { normalizeApiError } from '@/api/api-error'
import { getErrorMessage } from '@/lib/error-utils'

const PLATFORM_TENANT_SLUG_TAKEN_CODE = 'PLATFORM_TENANT_SLUG_TAKEN'
const PLATFORM_TENANT_SLUG_INVALID_CODE = 'PLATFORM_TENANT_SLUG_INVALID'
const PLATFORM_TENANT_SLUG_TOO_LONG_CODE = 'PLATFORM_TENANT_SLUG_TOO_LONG'

export type SlugTaken = { message: string; suggestedSlug: string | null }

/** Field error for a refused tenant slug (409 PLATFORM_TENANT_SLUG_TAKEN with a suggestion, 400 PLATFORM_TENANT_SLUG_INVALID without), or null for any other error. */
export function parseSlugTaken(error: unknown, fallback: string): SlugTaken | null {
  const normalized = normalizeApiError(error)
  if (normalized?.code === PLATFORM_TENANT_SLUG_INVALID_CODE || normalized?.code === PLATFORM_TENANT_SLUG_TOO_LONG_CODE) {
    return { message: getErrorMessage(error, fallback), suggestedSlug: null }
  }
  if (normalized?.code !== PLATFORM_TENANT_SLUG_TAKEN_CODE) return null
  return {
    message: getErrorMessage(error, fallback),
    suggestedSlug: normalized.params.suggestedSlug || null,
  }
}
