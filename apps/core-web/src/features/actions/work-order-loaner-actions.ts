import type { TFunction } from 'i18next'
import type { NavigateFunction } from 'react-router-dom'
import { CalendarPlus, CarFront } from 'lucide-react'

import type { WorkshopOrder } from '@/api/types'
import { can } from '@/access/access'
import { loanerShortUntil, type LoanerPickupOrder } from '@/features/workshop/loaner-pickup'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { ENTITY_ACTION_IDS, type EntityActionDefinition } from './entity-action'
import { buildActionDialogHref } from './use-action-dialog-param'

/** What "book a loaner" reads of a work order. */
export type WorkOrderLoanerRecord = {
  id: string
  status: WorkshopOrder['status']
  customerId?: string | null
  /** A loaner of this order is reserved or handed over: it is managed, not booked again. */
  hasOpenLoaner?: boolean
  /** The loaner ends before this pickup (AUT-4001). */
  loanerShortUntil?: string | null
}

export type WorkOrderLoanerActionContext = {
  navigate: NavigateFunction
  /** The open order page opens its booking dialog; without it (palette) the action opens the order with `?action=<id>`. */
  page?: { book?: () => void; matchPickup?: () => void }
}

export type WorkOrderLoanerActionDefinition = EntityActionDefinition<WorkOrderLoanerRecord, WorkOrderLoanerActionContext>

/** Mirrors the API (`LOANER_ORDER_NOT_OPEN`): a loaner is booked on scheduled, intake and in-progress orders only. */
export function isLoanerBookableOrderStatus(status: WorkshopOrder['status']) {
  return status === 'SCHEDULED' || status === 'INTAKE' || status === 'IN_PROGRESS'
}

/** An open loaner of the summary on the order: reserved or handed over. */
export function hasOpenLoanerBooking(loaner: Pick<NonNullable<WorkshopOrder['loanerBooking']>, 'status'> | null | undefined) {
  return loaner?.status === 'RESERVED' || loaner?.status === 'HANDED_OVER'
}

export function toWorkOrderLoanerRecord(
  order: Pick<WorkshopOrder, 'id' | 'customer_id'> & LoanerPickupOrder,
): WorkOrderLoanerRecord {
  return {
    id: order.id,
    status: order.status,
    customerId: order.customer_id,
    hasOpenLoaner: hasOpenLoanerBooking(order.loanerBooking),
    loanerShortUntil: loanerShortUntil(order),
  }
}

/** Runs on the open order page, else opens the order with `?action=<id>`. */
function runOnOrder(record: WorkOrderLoanerRecord, context: WorkOrderLoanerActionContext, actionId: string, onPage?: () => void) {
  if (onPage) onPage()
  else context.navigate(buildActionDialogHref(APP_ROUTE_PATHS.workshopOrderDetail.replace(':id', record.id), actionId))
}

/** Book a loaner from the work order: customer, order and period come from the order. */
export function createWorkOrderLoanerBookAction(t: TFunction<'workshop'>): WorkOrderLoanerActionDefinition {
  return {
    id: ENTITY_ACTION_IDS.workOrderLoanerBook,
    kind: 'dialog',
    label: t('registryActions.orderLoanerBook'),
    icon: CarFront,
    isAllowed: (access) => can(access, 'loaner.booking.create'),
    isEnabled: (record) =>
      Boolean(record.customerId) && !record.hasOpenLoaner && isLoanerBookableOrderStatus(record.status),
    run: (record, context) => runOnOrder(record, context, ENTITY_ACTION_IDS.workOrderLoanerBook, context.page?.book),
  }
}

/** Extend the loaner of the order to the promised pickup (AUT-4001). */
export function createWorkOrderLoanerMatchPickupAction(t: TFunction<'workshop'>): WorkOrderLoanerActionDefinition {
  return {
    id: ENTITY_ACTION_IDS.workOrderLoanerMatchPickup,
    kind: 'dialog',
    label: t('registryActions.orderLoanerMatchPickup'),
    icon: CalendarPlus,
    isAllowed: (access) => can(access, 'loaner.booking.update'),
    isEnabled: (record) => Boolean(record.loanerShortUntil),
    run: (record, context) =>
      runOnOrder(record, context, ENTITY_ACTION_IDS.workOrderLoanerMatchPickup, context.page?.matchPickup),
  }
}
