import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { getErrorCode } from '@/lib/error-utils'
import type { TyreOwnerNotice } from './tyre-owner'

/**
 * Confirmation of a hand-out to someone else than the owner. It holds for one `scope` (set and order) only.
 * A refusal by the API shows the warning even when this client could not tell (no `customer.read`).
 */
export function useOwnerConfirm(known: TyreOwnerNotice | null, scope: string) {
  const { t } = useTranslation('inventory')
  const [confirmedFor, setConfirmedFor] = useState<string | null>(null)
  const [refusedFor, setRefusedFor] = useState<string | null>(null)
  const notice = known ?? (refusedFor === scope ? { previous: false } : null)
  const confirmed = confirmedFor === scope
  const required = notice !== null && !confirmed
  return {
    notice,
    confirmed: notice !== null && confirmed,
    required,
    reason: required ? t('tyreStorage.owner.confirmReason') : null,
    setConfirmed: (next: boolean) => setConfirmedFor(next ? scope : null),
    noteRefusal: (error: unknown) => {
      if (getErrorCode(error) === 'TYRE_SET_OTHER_OWNER') setRefusedFor(scope)
    },
  }
}
