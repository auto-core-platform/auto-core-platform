import type { TFunction } from 'i18next'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import type { PickerlDueRow } from './pickerl-due-columns'

export type PickerlCardMenuHandlers = {
  onRecordPickerl: (row: PickerlDueRow) => void
  onOpenOrder: (order: NonNullable<PickerlDueRow['openPickerlOrder']>) => void
  onCreateOrder: (vehicleId: string) => void
}

function pickerlCardMenuActions(row: PickerlDueRow, t: TFunction<'vehicles'>, handlers: PickerlCardMenuHandlers) {
  const order = row.openPickerlOrder
  return [
    {
      id: ENTITY_ACTION_IDS.vehicleRecordInspection,
      label: t('pickerlDue.recordPickerl'),
      onClick: (target: PickerlDueRow) => handlers.onRecordPickerl(target),
    },
    order
      ? {
          id: ENTITY_ACTION_IDS.vehicleOpenInspectionOrder,
          label: t('pickerlDue.openOrder'),
          onClick: () => handlers.onOpenOrder(order),
        }
      : {
          id: ENTITY_ACTION_IDS.vehicleCreateInspectionOrder,
          label: t('pickerlDue.createOrder'),
          onClick: (target: PickerlDueRow) => handlers.onCreateOrder(target.id),
        },
  ]
}

/** Row context menu of the Pickerl due list: hidden rows offer "show again", active rows contact and hide. */
export function pickerlRowContextActions({
  row,
  t,
  onRecordContact,
  onHide,
  onUnhide,
  planHref,
  onPlan,
  phoneCard,
}: {
  row: PickerlDueRow
  t: TFunction<'vehicles'>
  onRecordContact: (row: PickerlDueRow) => void
  onHide: (row: PickerlDueRow) => void
  onUnhide: (vehicleId: string) => void
  /** Planner link of this row; null when there is nothing to plan. */
  planHref: string | null
  onPlan: (href: string) => void
  /** Phone cards show one button only, so the menu also carries the sticker and the §57a order action. */
  phoneCard?: PickerlCardMenuHandlers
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
    ...(phoneCard ? pickerlCardMenuActions(row, t, phoneCard) : []),
    {
      id: ENTITY_ACTION_IDS.vehiclePickerlHide,
      label: t('pickerlDue.hideAction'),
      onClick: (target: PickerlDueRow) => onHide(target),
    },
  ]
}
