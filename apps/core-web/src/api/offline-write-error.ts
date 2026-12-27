import { ClientValidationError } from './api-error'
import { isNetworkError } from './network-error'

/** A write that never reached the server; it carries the text "not saved" (AUT-2999). */
export class OfflineWriteError extends ClientValidationError {}

/** True when the request did not get through, so the same thing can be sent again later. */
export function isUnsentError(error: unknown): boolean {
  return error instanceof OfflineWriteError || isNetworkError(error)
}
