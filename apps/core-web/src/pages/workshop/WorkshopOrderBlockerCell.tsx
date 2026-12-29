import type { TFunction } from 'i18next'

import type { WorkshopOrder } from '@/api/types'
import { workshopOrderDuration } from './workshop-order-list-fields'

type Blocker = NonNullable<WorkshopOrder['blocker']>

/** The wording of the "Nächster Schritt" line where both name the same cause (AUT-4022). */
const REASONS: Record<Blocker['kind'], (t: TFunction<'workshop'>, blocker: Blocker) => string> = {
  CHECK_IN_OPEN: (t) => t('nextStep.checkInOpen'),
  AWAITING_APPROVAL: (t) => t('nextStep.awaitingApproval'),
  OVER_APPROVAL: (t) => t('orders.list.blocker.overApproval'),
  WAITING_PARTS: (t) => t('orders.list.blocker.waitingParts'),
  WAITING_CUSTOMER: (t) => t('orders.list.blocker.waitingCustomer'),
  PARTS_MISSING: (t, blocker) => t('nextStep.partsMissing', { count: blocker.count ?? 1 }),
  PARTS_TO_PICK: (t, blocker) => t('nextStep.partsToPick', { count: blocker.count ?? 1 }),
  READY_FOR_BILLING: (t) => t('nextStep.readyForBilling'),
  PICKUP_OVERDUE: (t) => t('orders.list.blocker.pickupOverdue'),
  NO_MECHANIC: (t) => t('orders.list.blocker.noMechanic'),
  NO_TASKS: (t) => t('nextStep.noTasks'),
  WORK_RUNNING: (t, blocker) => t('nextStep.workRunning', { done: blocker.count ?? 0, total: blocker.total ?? 0 }),
  WAITING_FOR_ARRIVAL: (t) => t('nextStep.waitingForArrival'),
  WAITING_TO_START: (t) => t('nextStep.waitingToStart'),
  CAR_WITH_CUSTOMER: (t) => t('carAway.markShort'),
  CALL_CUSTOMER: (t) => t('carAway.callCustomer'),
}

function sinceText(t: TFunction<'workshop'>, since: string): string {
  const { unit, count } = workshopOrderDuration(since)
  if (unit === 'minutes') return t('orders.list.since.minutes', { count })
  if (unit === 'hours') return t('orders.list.since.hours', { count })
  return t('orders.list.since.days', { count })
}

export function WorkshopOrderBlockerCell({ blocker, t }: { blocker: Blocker; t: TFunction<'workshop'> }) {
  return (
    <span className="block min-w-0 break-words md:min-w-44" data-testid="workshop-order-blocker">
      <span>{REASONS[blocker.kind](t, blocker)}</span>
      {blocker.since ? <span className="whitespace-nowrap text-muted-foreground"> {sinceText(t, blocker.since)}</span> : null}
    </span>
  )
}
