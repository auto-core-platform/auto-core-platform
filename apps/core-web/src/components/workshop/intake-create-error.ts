import { getBadRequestFields, getErrorMessage, normalizeApiError } from '@/api/api-error'
import { getErrorStatus } from '@/lib/error-utils'

/** What the intake dialog shows for a refused order create: the German reason, the field it belongs to, and whether a retry makes sense. */
export type IntakeCreateError = {
  text: string
  /** The server named the fuel level: the text sits at that field. */
  fuelLevel: boolean
  /** Only a lost connection or a 5xx may be sent again; a 4xx was refused on its merits and never is. */
  retryable: boolean
}

function namesFuelLevel(error: unknown): boolean {
  if (getErrorStatus(error) !== 400) return false
  return (
    getBadRequestFields(error).includes('fuelLevel') ||
    (normalizeApiError(error)?.violations ?? []).some((issue) => issue.field === 'fuelLevel')
  )
}

export function describeIntakeCreateError(
  error: unknown,
  messages: { createFailed: string; fuelLevel: string },
): IntakeCreateError {
  const status = getErrorStatus(error)
  const fuelLevel = namesFuelLevel(error)
  return {
    text: fuelLevel ? messages.fuelLevel : getErrorMessage(error, messages.createFailed),
    fuelLevel,
    retryable: status === null || status >= 500,
  }
}
