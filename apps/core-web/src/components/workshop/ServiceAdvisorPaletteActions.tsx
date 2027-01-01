import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import type { WorkshopOrder } from '@/api/types'
import { useResponsibleEmployees } from '@/components/employees/use-responsible-employees'
import { createServiceAdvisorAction, isServiceAdvisorLocked } from '@/features/actions/service-advisor-actions'
import { useActionAccess } from '@/features/actions/use-action-access'
import { usePublishCurrentRecordActions } from '@/features/actions/use-current-record-actions'

/** Publishes "change the service advisor" to Cmd+K for the order on screen; renders nothing. */
export function ServiceAdvisorPaletteActions({
  order,
  change,
}: {
  order: WorkshopOrder
  change: (employeeId: string | null) => Promise<void>
}) {
  const { t } = useTranslation('workshop')
  const access = useActionAccess()
  const { offered } = useResponsibleEmployees()
  const record = useMemo(() => ({ id: order.id }), [order.id])
  const runContext = useMemo(() => ({ changeAdvisor: change }), [change])
  const currentId = order.service_advisor_id ?? null
  const locked = isServiceAdvisorLocked(order)
  const definitions = useMemo(
    () => [
      createServiceAdvisorAction(currentId, locked, offered, {
        action: t('serviceAdvisor.action'),
        none: t('serviceAdvisor.none'),
      }),
    ],
    [currentId, locked, offered, t],
  )
  usePublishCurrentRecordActions('workshop_order', record, definitions, runContext, access, order.order_number ?? order.id)
  return null
}
