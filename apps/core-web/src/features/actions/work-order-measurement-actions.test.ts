import type { TFunction } from 'i18next'
import { describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'

import { ENTITY_ACTION_IDS, filterEntityActions } from './entity-action'
import {
  createWorkOrderMeasurementActions,
  type WorkOrderMeasurementActionContext,
} from './work-order-measurement-actions'

const t = ((key: string) => key) as TFunction<'workshop'>
const definitions = createWorkOrderMeasurementActions(t)

describe('work order measurement registry actions', () => {
  it.each([
    ['OWNER', true],
    ['ADMIN', true],
    ['SALES', true],
    ['ACCOUNTING', false],
    ['DEMO', false],
    ['TECH', false],
    [null, false],
  ] as const)('gates import measurement for role %s -> %s', (role, allowed) => {
    const ids = filterEntityActions(definitions, accessForRole(role), { id: 'order-1' }).map((a) => a.id)
    if (allowed) {
      expect(ids).toEqual([ENTITY_ACTION_IDS.workOrderImportMeasurement])
    } else {
      expect(ids).toEqual([])
    }
  })

  it('requires a non-empty order id', () => {
    expect(filterEntityActions(definitions, accessForRole('ADMIN'), { id: '' })).toEqual([])
  })

  it('calls page.openImport on the page and navigates with ?action from Cmd+K', () => {
    const navigate = vi.fn()
    const openImport = vi.fn()
    const action = definitions[0]

    const pageContext: WorkOrderMeasurementActionContext = {
      navigate,
      page: { openImport },
    }
    action.run({ id: 'order-1' }, pageContext)
    expect(openImport).toHaveBeenCalledTimes(1)
    expect(navigate).not.toHaveBeenCalled()

    const paletteContext: WorkOrderMeasurementActionContext = { navigate }
    action.run({ id: 'order-1' }, paletteContext)
    expect(navigate).toHaveBeenCalledWith(
      '/workshop/orders/order-1?action=workOrder.importMeasurement',
    )
  })
})
