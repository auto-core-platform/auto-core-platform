import { useTranslation } from 'react-i18next'
import type { Access } from '@/access/access'
import { SIDE_ACTION } from '@/components/document/SideCardHeader'
import { Button } from '@/components/ui/button'
import { ENTITY_ACTION_IDS, filterEntityActions } from '@/features/actions/entity-action'
import { RegistryActionByIdButton } from '@/features/actions/RegistryActionButton'
import type {
  WorkOrderEstimateActionContext,
  WorkOrderEstimateActionDefinition,
  WorkOrderEstimateActionRecord,
} from '@/features/actions/work-order-estimate-actions'
import type { WorkshopEstimateStatus } from '@/api/workshop-estimates'

export const CHECKOUT_FOOTER_ID = 'order-checkout'

export function focusCheckout() {
  const footer = document.getElementById(CHECKOUT_FOOTER_ID)
  footer?.scrollIntoView({ block: 'end' })
  footer?.querySelector<HTMLElement>('button')?.focus()
}

interface EstimateNextStepsProps {
  status: WorkshopEstimateStatus | undefined
  canEdit: boolean
  actions: WorkOrderEstimateActionDefinition[]
  actionRecord: WorkOrderEstimateActionRecord
  runContext: WorkOrderEstimateActionContext
  access: Access
}

/** After the customer decided: approved goes on to scheduling this order, declined to the billing bar. */
export function EstimateNextSteps({ status, canEdit, actions, actionRecord, runContext, access }: EstimateNextStepsProps) {
  const { t } = useTranslation('workshop')
  if (!canEdit || (status !== 'APPROVED' && status !== 'DECLINED')) return null
  if (
    status === 'APPROVED' &&
    !filterEntityActions(actions, access, actionRecord).some((action) => action.id === ENTITY_ACTION_IDS.workOrderPlanAppointment)
  ) {
    return null
  }
  return (
    <div className='flex flex-wrap items-center gap-2' role='group' aria-label={t('estimateCard.nextSteps.label')} data-testid='estimate-next-steps'>
      {status === 'APPROVED' ? (
        <RegistryActionByIdButton
          definitions={actions}
          actionId={ENTITY_ACTION_IDS.workOrderPlanAppointment}
          record={actionRecord}
          runContext={runContext}
          access={access}
          size='sm'
          variant='outline'
          showIcon={false}
          className={SIDE_ACTION}
        />
      ) : (
        <Button type='button' size='sm' variant='outline' className={SIDE_ACTION} onClick={focusCheckout}>
          {t('estimateCard.nextSteps.toBilling')}
        </Button>
      )}
    </div>
  )
}
