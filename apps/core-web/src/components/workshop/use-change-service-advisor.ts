import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import type { WorkshopOrder } from '@/api/types'
import { useUpdateWorkshopOrder } from '@/api/workshop'
import { getErrorMessage } from '@/lib/error-utils'

/** AUT-4906: saves the service advisor of an order (null = nobody), unless somebody changed it meanwhile. */
export function useChangeServiceAdvisor({ id, service_advisor_id }: Pick<WorkshopOrder, 'id' | 'service_advisor_id'>) {
  const { t } = useTranslation('workshop')
  const { mutateAsync, isPending } = useUpdateWorkshopOrder()
  const expectedServiceAdvisorId = service_advisor_id ?? null

  const change = useCallback(
    async (serviceAdvisorId: string | null) => {
      try {
        await mutateAsync({ id, serviceAdvisorId, expectedServiceAdvisorId })
        toast.success(t('serviceAdvisor.saved'))
      } catch (error: unknown) {
        toast.error(getErrorMessage(error, t('serviceAdvisor.saveFailed')))
      }
    },
    [expectedServiceAdvisorId, id, mutateAsync, t],
  )
  return { change, isPending }
}
