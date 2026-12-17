import type { TFunction } from 'i18next'
import type { NavigateFunction } from 'react-router-dom'
import { CarFront } from 'lucide-react'

import type { WorkshopOrder } from '@/api/types'
import { can } from '@/access/access'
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
}

export type WorkOrderLoanerActionContext = {
  navigate: NavigateFunction
  /** The open order page opens its booking dialog; without it (palette) the action opens the order with `?action=<id>`. */
  page?: { book?: () => void }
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

export function toWorkOrderLoanerRecord(order: Pick<WorkshopOrder, 'id' | 'status' | 'customer_id' | 'loanerBooking'>): WorkOrderLoanerRecord {
  return {
    id: order.id,
    status: order.status,
    customerId: order.customer_id,
    hasOpenLoaner: hasOpenLoanerBooking(order.loanerBooking),
  }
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
    run: (record, context) => {
      if (context.page?.book) context.page.book()
      else {
        context.navigate(
          buildActionDialogHref(
            APP_ROUTE_PATHS.workshopOrderDetail.replace(':id', record.id),
            ENTITY_ACTION_IDS.workOrderLoanerBook,
          ),
        )
      }
    },
  }
}
