import type { TFunction } from 'i18next'
import type { NavigateFunction } from 'react-router-dom'
import { Eye, EyeOff, ExternalLink, Phone } from 'lucide-react'

import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { canRecordVehicleInspection } from '@/components/vehicles/vehicle-pickerl-permissions'
import { canEditVehicle, canOpenVehicle } from './action-role-predicates'
import { ENTITY_ACTION_IDS, type EntityActionDefinition } from './entity-action'

export type VehicleListRow = {
  id: string
  vehicle: string
}

export type VehicleRowActionContext = {
  navigate: NavigateFunction
  t: TFunction<'vehicles'>
}

export function createVehicleRowActions(
  t: TFunction<'vehicles'>,
): EntityActionDefinition<VehicleListRow, VehicleRowActionContext>[] {
  return [
    {
      id: ENTITY_ACTION_IDS.vehicleOpen,
      kind: 'navigate',
      label: t('list.actions.open'),
      icon: ExternalLink,
      shortcutKey: 'o',
      isAllowed: canOpenVehicle,
      isEnabled: () => true,
      run: (row, { navigate }) => {
        navigate(APP_ROUTE_PATHS.vehicleDetail.replace(':id', row.id))
      },
    },
  ]
}

export function createVehiclePickerlContactAction<TRecord extends { id: string }>(
  t: TFunction<'vehicles'>,
  onRecordContact?: (record: TRecord) => void,
): EntityActionDefinition<TRecord, Record<string, never>> {
  return {
    id: ENTITY_ACTION_IDS.vehiclePickerlContact,
    kind: 'dialog',
    label: t('pickerlDue.recordContact'),
    icon: Phone,
    isAllowed: canRecordVehicleInspection,
    isEnabled: () => true,
    run: (row) => {
      onRecordContact?.(row)
    },
  }
}

export function createGewaehrleistungFollowUpAction<TRecord extends { id: string }>(
  t: TFunction<'vehicles'>,
  onFollowUp?: (record: TRecord) => void,
): EntityActionDefinition<TRecord, Record<string, never>> {
  return {
    id: ENTITY_ACTION_IDS.gewaehrleistungFollowUp,
    kind: 'dialog',
    label: t('followUp.action'),
    icon: Phone,
    isAllowed: canEditVehicle,
    isEnabled: () => true,
    run: (row) => {
      onFollowUp?.(row)
    },
  }
}

export function createGewaehrleistungCallReasonAction<TRecord extends { id: string }>(
  t: TFunction<'vehicles'>,
  onChooseReason?: (record: TRecord) => void,
): EntityActionDefinition<TRecord, Record<string, never>> {
  return {
    id: ENTITY_ACTION_IDS.gewaehrleistungCallReason,
    kind: 'dialog',
    label: t('callReason.action'),
    icon: Phone,
    isAllowed: canEditVehicle,
    isEnabled: () => true,
    run: (row) => {
      onChooseReason?.(row)
    },
  }
}

export function createVehiclePickerlHideAction<TRecord extends { id: string }>(
  t: TFunction<'vehicles'>,
  onHide?: (record: TRecord) => void,
): EntityActionDefinition<TRecord, Record<string, never>> {
  return {
    id: ENTITY_ACTION_IDS.vehiclePickerlHide,
    kind: 'dialog',
    label: t('pickerlDue.hideAction'),
    icon: EyeOff,
    isAllowed: canRecordVehicleInspection,
    isEnabled: () => true,
    run: (row) => {
      onHide?.(row)
    },
  }
}

export function createVehiclePickerlUnhideAction<TRecord extends { id: string }>(
  t: TFunction<'vehicles'>,
  onUnhide?: (record: TRecord) => void,
): EntityActionDefinition<TRecord, Record<string, never>> {
  return {
    id: ENTITY_ACTION_IDS.vehiclePickerlUnhide,
    kind: 'run',
    label: t('pickerlDue.unhideAction'),
    icon: Eye,
    isAllowed: canRecordVehicleInspection,
    isEnabled: () => true,
    run: (row) => {
      onUnhide?.(row)
    },
  }
}
