import { SIDE_LINES } from '@/components/document/SideCardHeader'
import { cn } from '@/lib/utils'
import { useAccess } from '@/access/use-access'
import type { WorkshopOrder } from '@/api/types'
import { MechanicFindingAdvisorPanel } from '@/components/workshop/MechanicFindingAdvisorPanel'
import { OpenFindingsBanner, ORDER_ESTIMATE_ANCHOR_ID } from '@/components/workshop/OpenFindingsBanner'
import { ResumeWaitingTasksPanel } from '@/components/workshop/ResumeWaitingTasksPanel'
import { OrderCustomerContactHost } from '@/components/workshop/OrderCustomerContactHost'
import { WorkshopCommunicationTimeline } from '@/components/workshop/WorkshopCommunicationTimeline'
import { VehicleHolderHint } from '@/components/workshop/VehicleHolderHint'
import { EstimateReadOnlyCard } from '@/components/workshop/EstimateReadOnlyCard'
import { WorkshopEstimateCard } from '@/components/workshop/WorkshopEstimateCard'
import { WorkshopRescheduleNoticeHost } from '@/components/workshop/WorkshopRescheduleNoticeHost'
import { WorkshopReadyEmailNotice } from '@/components/workshop/WorkshopReadyEmailNotice'
import { canOpenEstimate } from '@/features/actions/action-role-predicates'
import { ApprovalLimitContext } from '@/features/workshop/approval-limit'
import { useExtraWorkWarning } from '@/features/workshop/use-extra-work-warning'
import { estimateCardCustomerOf } from '@/features/workshop/payer-references'
import { canManageWorkshopEstimates } from '@/features/workshop/workshop-estimate-permissions'
import { OrderBlockNotice } from './OrderBlockNotice'

/** The open mechanic findings at the top of the order, for the same members as the findings in the context column. */
export function OrderOpenFindings({ order }: { order: WorkshopOrder }) {
  const access = useAccess()
  if (!canManageWorkshopEstimates(access)) return null
  return <OpenFindingsBanner order={order} />
}

/** The tasks the customer still has to answer. Their work does not go on until the advisor resumes them (AUT-355). */
function countWaitingTasks(tasks: ReadonlyArray<{ status: string }> | null | undefined): number {
  return (tasks ?? []).filter((task) => task.status === 'WAITING_CUSTOMER').length
}

/**
 * The estimate card (Kostenrahmen at its top) for the main column, with the not-the-holder hint (AUT-2531) above it.
 * Members who only read estimates (accounting, AUT-3896) get the read-only card.
 */
export function OrderEstimatePanel({ order, isLocked }: { order: WorkshopOrder; isLocked: boolean }) {
  const access = useAccess()
  useExtraWorkWarning(order)
  if (!canManageWorkshopEstimates(access)) {
    if (!canOpenEstimate(access)) return null
    return (
      <div id={ORDER_ESTIMATE_ANCHOR_ID} className='scroll-mt-4'>
        <EstimateReadOnlyCard orderId={order.id} orderStatus={order.status} />
      </div>
    )
  }
  return (
    <div id={ORDER_ESTIMATE_ANCHOR_ID} className={cn('scroll-mt-4 border-t-0! empty:hidden', SIDE_LINES)}>
      <OrderBlockNotice order={order} />
      <VehicleHolderHint customerId={order.customer?.id} vehicleId={order.vehicle_id} />
      <ApprovalLimitContext value={order.approvalLimitCheck ?? null}>
        <WorkshopEstimateCard
          orderId={order.id}
          orderStatus={order.status}
          isLocked={isLocked}
          orderRevision={JSON.stringify(order.tasks ?? [])}
          customer={estimateCardCustomerOf(order)}
          vehicleId={order.vehicle_id}
          tasks={order.tasks}
        />
      </ApprovalLimitContext>
    </div>
  )
}

/** Tasks waiting for the customer's answer, below the repair tasks in the main column. */
export function OrderWaitingTasksPanel({ order }: { order: WorkshopOrder }) {
  const access = useAccess()
  if (!canManageWorkshopEstimates(access)) return null
  return (
    <ResumeWaitingTasksPanel
      orderId={order.id}
      waitingCount={countWaitingTasks(order.tasks)}
      orderStatus={order.status}
    />
  )
}

/** What waits for the advisor: mechanic findings and the messages to the customer. */
export function OrderAdvisorSidePanels({ order }: { order: WorkshopOrder }) {
  const access = useAccess()
  if (!canManageWorkshopEstimates(access)) return null

  return (
    <>
      <MechanicFindingAdvisorPanel orderId={order.id} tasks={order.tasks} />
      <WorkshopReadyEmailNotice
        orderId={order.id}
        notice={order.ready_email_notice}
        customer={order.customer ?? null}
      />
      <WorkshopRescheduleNoticeHost order={order} />
      <OrderCustomerContactHost order={order} />
    </>
  )
}

/** What the customer was told and decided. */
export function OrderCommunicationPanel({ order }: { order: WorkshopOrder }) {
  const access = useAccess()
  return canManageWorkshopEstimates(access) ? <WorkshopCommunicationTimeline orderId={order.id} /> : null
}
