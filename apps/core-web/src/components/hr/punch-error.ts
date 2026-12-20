import { i18n } from '@/lib/i18n'
import { isNetworkError } from '@/api/network-error'
import { getErrorMessage } from '@/lib/error-utils'

/** Failure text of a punch; offline says plainly that nothing was booked (AUT-2999). */
export function getPunchErrorMessage(error: unknown, fallbackMessage: string): string {
  return isNetworkError(error) ? i18n.t('hr:punchConfirm.offline') : getErrorMessage(error, fallbackMessage)
}
