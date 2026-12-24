import { useIsMutating } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { workshopKeys } from '@/api/workshop'
import { useHasInvalidLineField } from './invalid-line-fields'

/**
 * Why the estimate cannot be sent yet (AUT-3874): a line field is invalid, or the lines or their total are still on
 * the way to the server. The server totals what it has stored, so sending earlier would send the old price.
 */
export function useEstimateSendGate(estimateRefreshing: boolean) {
  const { t } = useTranslation('workshop')
  const invalid = useHasInvalidLineField()
  const saving = useIsMutating({ mutationKey: workshopKeys.taskLineItemsSave() }) > 0 || estimateRefreshing
  let reason: string | null = null
  if (invalid) reason = t('estimateSend.blocked.invalidField')
  else if (saving) reason = t('estimateSend.blocked.saving')
  return { invalid, saving, reason }
}
