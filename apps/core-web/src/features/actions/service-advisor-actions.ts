import type { TFunction } from 'i18next'
import { UserRound } from 'lucide-react'

import type { Access } from '@/access/access'
import type { WorkshopOrder } from '@/api/types'
import { canReadEmployees, canUpdateWorkshopOrder, isWorkshopOrderLockedStatus } from './action-role-predicates'
import { ENTITY_ACTION_IDS, type EntityActionDefinition } from './entity-action'
import { sanitizeActionIdSegment } from './work-order-row-actions'

/** The API takes at most this many orders in one handover. */
export const MAX_BULK_SERVICE_ADVISOR_ORDERS = 100

type ServiceAdvisorRunContext = {
  changeAdvisor: (employeeId: string | null) => void | Promise<void>
}

/** A closed order and a finished stock preparation keep their service advisor. */
export function isServiceAdvisorLocked({ status, purpose }: Pick<WorkshopOrder, 'status' | 'purpose'>): boolean {
  return isWorkshopOrderLockedStatus(status) || (purpose === 'STOCK_PREP' && status === 'COMPLETED')
}

/** The change needs the list of employees to choose from. */
export function canChangeServiceAdvisor(access: Access): boolean {
  return canUpdateWorkshopOrder(access) && canReadEmployees(access)
}

/** AUT-4906: "change the service advisor" in Cmd+K: pick the person or nobody. */
export function createServiceAdvisorAction(
  currentId: string | null,
  locked: boolean,
  people: ReadonlyArray<{ id: string; name: string }>,
  labels: { action: string; none: string },
): EntityActionDefinition<{ id: string }, ServiceAdvisorRunContext> {
  const baseId = ENTITY_ACTION_IDS.workOrderServiceAdvisor
  return {
    id: baseId,
    kind: 'run',
    label: labels.action,
    icon: UserRound,
    isAllowed: canChangeServiceAdvisor,
    isEnabled: () => !locked && people.length > 0,
    children: [{ id: null, name: labels.none }, ...people].map((person) => ({
      id: `${baseId}.${person.id ? sanitizeActionIdSegment(person.id) : 'none'}`,
      label: person.name,
      icon: UserRound,
      isEnabled: () => person.id !== currentId,
      run: async (_record: { id: string }, context: ServiceAdvisorRunContext) => {
        await context.changeAdvisor(person.id)
      },
    })),
    run: () => {},
  }
}

export type ServiceAdvisorOrder = {
  id: string
  orderNo: string
  serviceAdvisorId?: string | null
}

type BulkServiceAdvisorRunContext = { openDialog: () => void }

/** AUT-4906: hands the selected orders over to another service advisor. */
export function createBulkServiceAdvisorAction(
  t: TFunction<'workshop'>,
): EntityActionDefinition<ServiceAdvisorOrder[], BulkServiceAdvisorRunContext> {
  return {
    id: ENTITY_ACTION_IDS.workOrderBulkServiceAdvisor,
    kind: 'dialog',
    label: t('serviceAdvisor.bulk.action'),
    icon: UserRound,
    isAllowed: canChangeServiceAdvisor,
    isEnabled: (orders) => orders.length > 0 && orders.length <= MAX_BULK_SERVICE_ADVISOR_ORDERS,
    run: (_orders, { openDialog }) => openDialog(),
  }
}
