import type { AutosignKind, AutosignTestResult } from '@/api/autosign-connections'
import { getErrorCode } from '@/lib/error-utils'

export type AutosignCreateForm = {
  legalEntityId: string
  baseUrl: string
  apiUserId: string
  apiKey: string
  kinds: AutosignKind[]
}

export const EMPTY_CREATE_FORM: AutosignCreateForm = {
  legalEntityId: '',
  baseUrl: '',
  apiUserId: '',
  apiKey: '',
  kinds: ['WORKSHOP_ESTIMATE', 'CUSTOMER_PRIVACY_DECLARATION'],
}

export type CreateBlockedReason = 'entity' | 'baseUrl' | 'apiUser' | 'apiKey'

/** First missing required field; `null` when the dialog may submit. Drives the reason line under the button. */
export function createBlockedReason(form: AutosignCreateForm): CreateBlockedReason | null {
  if (!form.legalEntityId) return 'entity'
  if (!form.baseUrl.trim()) return 'baseUrl'
  if (!form.apiUserId.trim()) return 'apiUser'
  if (!form.apiKey) return 'apiKey'
  return null
}

export const TEST_STATUS_COPY: Record<AutosignTestResult['status'], 'connected' | 'credentialsInvalid' | 'unreachable'> = {
  CONNECTED: 'connected',
  CREDENTIALS_INVALID: 'credentialsInvalid',
  UNREACHABLE: 'unreachable',
}

/** The server refuses a base URL that is not public HTTPS on port 443 (field error under the URL input). */
export function isBaseUrlRejected(error: unknown): boolean {
  return getErrorCode(error) === 'AUTOSIGN_BASE_URL_NOT_ALLOWED'
}

export function toggleValue<T>(values: readonly T[], value: T, on: boolean): T[] {
  const without = values.filter((entry) => entry !== value)
  return on ? [...without, value] : without
}
