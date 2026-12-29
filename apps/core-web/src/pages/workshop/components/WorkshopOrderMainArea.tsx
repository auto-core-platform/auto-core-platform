import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate } from 'react-router-dom'
import { useAccess } from '@/access/use-access'
import type { WorkshopOrder } from '@/api/types'
import { Button } from '@/components/ui/button'
import { ORDER_ESTIMATE_ANCHOR_ID } from '@/components/workshop/OpenFindingsBanner'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { RegistryActionByIdButton } from '@/features/actions/RegistryActionButton'
import { createWorkOrderCarAwayActions } from '@/features/actions/work-order-car-away-actions'
import { NEW_TASK_INPUT_ID } from '@/features/workshop/task-capture-anchor'
import type { WorkshopOrderStep } from '../hooks/useWorkshopOrderStep'
import { OrderAcceptAction } from './OrderAcceptAction'
import { WorkOrderDetailActionButton, type WorkOrderDetailActionBinding } from './WorkOrderDetailActionButton'

const MAIN = 'max-md:min-h-11 max-md:px-4'

function CarArrivalButton({ order }: { order: WorkshopOrder }) {
  const { t } = useTranslation('workshop')
  const navigate = useNavigate()
  const access = useAccess()
  return (
    <RegistryActionByIdButton
      definitions={createWorkOrderCarAwayActions(t)}
      actionId={ENTITY_ACTION_IDS.workOrderCarArrival}
      record={{ orderId: order.id, orderStatus: order.status, carWithCustomerSince: order.car_with_customer_since }}
      runContext={{ navigate }}
      access={access}
      variant="default"
      size="lg"
      className={MAIN}
      showIcon={false}
    />
  )
}

function AddTaskButton() {
  const { t } = useTranslation('workshop')
  const focusField = () => {
    const field = document.getElementById(NEW_TASK_INPUT_ID)
    field?.scrollIntoView({ block: 'center' })
    field?.focus()
  }
  return (
    <Button size="lg" className={MAIN} data-action-exempt="ui-state" onClick={focusField}>
      {t('orderPage.main.addTask')}
    </Button>
  )
}

/** Leads to the version that waits. A second click on a hash that is set already does not navigate, so it scrolls itself. */
function OpenApprovalLink({ version }: { version: number | null }) {
  const { t } = useTranslation('workshop')
  const anchor = version === null ? ORDER_ESTIMATE_ANCHOR_ID : `estimate-version-${version}`
  const scroll = () => {
    const target = document.getElementById(anchor) ?? document.getElementById(ORDER_ESTIMATE_ANCHOR_ID)
    target?.scrollIntoView({ block: 'center' })
  }
  return (
    <Button size="lg" className={MAIN} asChild>
      <Link to={{ hash: `#${anchor}` }} onClick={scroll}>{t('orderPage.main.openApproval')}</Link>
    </Button>
  )
}

type MainAreaProps = {
  order: WorkshopOrder
  step: WorkshopOrderStep
  checkInHref: string | null
  /** Open until the order is finished; it asks first for what is still open. */
  finish: { run: () => void; running: boolean }
  actionBinding: WorkOrderDetailActionBinding
}

/** The one main action of the work order; undefined where the checkout is it. Which one it is, `workshopOrderMainAction` decides. */
export function workshopOrderMainButton({ order, step, checkInHref, finish, actionBinding }: MainAreaProps): ReactNode | undefined {
  switch (step.main) {
    case 'accept':
      return <OrderAcceptAction order={order} />
    case 'checkIn':
      return <CheckInLink to={checkInHref ?? ''} />
    case 'carArrival':
      return <CarArrivalButton order={order} />
    case 'addTask':
      return <AddTaskButton />
    case 'openApproval':
      return <OpenApprovalLink version={step.step && 'estimateVersion' in step.step ? step.step.estimateVersion : null} />
    case 'finish':
      return <FinishButton {...finish} binding={actionBinding} />
    case 'checkout':
    case 'openInvoice':
      return undefined
    default:
      return null
  }
}

function CheckInLink({ to }: { to: string }) {
  const { t } = useTranslation('workshop')
  return (
    <Button size="lg" className={MAIN} data-action-id={ENTITY_ACTION_IDS.workOrderCheckIn} asChild>
      <Link to={to} data-testid="workshop-order-check-in-link">{t('orderHeader.startCheckIn')}</Link>
    </Button>
  )
}

function FinishButton({ run, running, binding }: MainAreaProps['finish'] & { binding: WorkOrderDetailActionBinding }) {
  return (
    <WorkOrderDetailActionButton
      binding={binding}
      actionId={ENTITY_ACTION_IDS.workOrderFinish}
      page={{ finishOrder: run }}
      variant="default"
      size="lg"
      className={MAIN}
      showIcon={false}
      loading={running}
      disabled={running}
      aria-busy={running}
      data-testid="workshop-order-finish"
    />
  )
}
