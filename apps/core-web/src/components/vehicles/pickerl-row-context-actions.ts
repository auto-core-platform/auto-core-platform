import type { TFunction } from 'i18next'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import type { PickerlDueRow } from './pickerl-due-columns'

/** Row context menu of the Pickerl due list: hidden rows offer "show again", active rows contact and hide. */
export function pickerlRowContextActions({
  row,
  t,
  onRecordContact,
  onHide,
  onUnhide,
  planHref,
  onPlan,
}: {
  row: PickerlDueRow
  t: TFunction<'vehicles'>
  onRecordContact: (row: PickerlDueRow) => void
  onHide: (row: PickerlDueRow) => void
  onUnhide: (vehicleId: string) => void
  /** Planner link of this row; null when there is nothing to plan. */
  planHref: string | null
  onPlan: (href: string) => void
}) {
  if (row.hidden) {
    return [
      {
        id: ENTITY_ACTION_IDS.vehiclePickerlUnhide,
        label: t('pickerlDue.unhideAction'),
        onClick: (target: PickerlDueRow) => onUnhide(target.id),
      },
    ]
  }
  const plan = planHref
    ? [{ id: 'due.planAppointment', label: t('dueRowActions.plan'), onClick: () => onPlan(planHref) }]
    : []
  return [
    ...plan,
    {
      id: ENTITY_ACTION_IDS.vehiclePickerlContact,
      label: t('pickerlDue.recordContact'),
      onClick: (target: PickerlDueRow) => onRecordContact(target),
    },
    {
      id: ENTITY_ACTION_IDS.vehiclePickerlHide,
      label: t('pickerlDue.hideAction'),
      onClick: (target: PickerlDueRow) => onHide(target),
    },
  ]
}
