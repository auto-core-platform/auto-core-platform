import { useMemo } from 'react'
import type { TFunction } from 'i18next'
import type { NavigateFunction } from 'react-router-dom'

import { executeEntityAction } from './entity-action'
import { useActionParamDispatch } from './use-action-dialog-param'
import { useActionAccess } from './use-action-access'
import {
  createVehicleStockReportsActions,
  listVehicleStockReportsActions,
  type VehicleStockReportsActionContext,
  type VehicleStockReportsActionRecord,
} from './vehicle-stock-reports-actions'

/**
 * The reports page's registry actions plus the Cmd+K link (`?action=<id>`), which runs an action with the
 * same role and enabled gate as its page button.
 */
export function useVehicleStockReportsActions(
  t: TFunction<'vehicleStock'>,
  record: VehicleStockReportsActionRecord,
  context: VehicleStockReportsActionContext & { navigate: NavigateFunction },
  ready = true,
) {
  const access = useActionAccess()
  const actions = useMemo(() => createVehicleStockReportsActions(t), [t])
  const list = useMemo(() => listVehicleStockReportsActions(t), [t])
  useActionParamDispatch((actionId) => {
    if (!access.ready || !ready) return false
    const action = list.find((item) => item.id === actionId)
    if (!action) return false
    if (action.isAllowed(access) && action.isEnabled(record)) {
      executeEntityAction(action, record, context)
    }
    return true
  })
  return { access, actions }
}
