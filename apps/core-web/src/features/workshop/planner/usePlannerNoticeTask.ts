import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { addNoticeTask, vehicleNoticeKeys } from '@/api/vehicle-notices'
import { workshopKeys } from '@/api/workshop'
import type { PlannerCreatePrefill } from '@/components/workshop/planner/PlannerCreateSheet'
import { getErrorMessage } from '@/lib/error-utils'

/**
 * Adds the campaign or recall the sheet was opened for as a task of the new order, which marks the case as planned.
 * Skipped when the advisor picked another vehicle. Never throws: the order exists already.
 */
export function usePlannerNoticeTask(prefill: PlannerCreatePrefill | null) {
  const { t } = useTranslation('workshop')
  const queryClient = useQueryClient()
  return async (orderId: string, vehicleId: string): Promise<void> => {
    if (!prefill?.noticeId || prefill.vehicleId !== vehicleId) return
    try {
      await addNoticeTask(orderId, prefill.noticeId)
    } catch (error) {
      toast.error(
        getErrorMessage(error, t('vehicleNotices.intakeTaskFailed', { actions: prefill.reportedProblem ?? '' })),
      )
    }
    void queryClient.invalidateQueries({ queryKey: vehicleNoticeKeys.all })
    void queryClient.invalidateQueries({ queryKey: workshopKeys.all })
  }
}
