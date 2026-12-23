import type { TFunction } from 'i18next'
import { ArrowRightLeft } from 'lucide-react'
import { ENTITY_ACTION_IDS, type EntityActionDefinition } from './entity-action'

export type WorkOrderSwitchSiteRecord = { id: string; siteId: string; siteName: string }

export type WorkOrderSwitchSiteContext = { switchSite: (siteId: string) => void }

/**
 * `workOrder.switchSite`: switches to the site that owns the opened order (AUT-4020). The API names that site only to
 * members who may activate it, so there is no further role rule here.
 */
export function createWorkOrderSwitchSiteAction(
  t: TFunction<'workshop'>,
  siteName: string,
): EntityActionDefinition<WorkOrderSwitchSiteRecord, WorkOrderSwitchSiteContext> {
  return {
    id: ENTITY_ACTION_IDS.workOrderSwitchSite,
    kind: 'run',
    label: t('orderDetail.switchSite', { site: siteName }),
    icon: ArrowRightLeft,
    isAllowed: () => true,
    isEnabled: () => true,
    run: (record, { switchSite }) => switchSite(record.siteId),
  }
}
