import type { TFunction } from 'i18next'
import { describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import { ENTITY_ACTION_IDS, filterEntityActions } from './entity-action'
import { createWorkOrderHandoverActions, type WorkOrderHandoverActionContext } from './work-order-handover-actions'

const t = ((key: string) => key) as TFunction<'workshop'>
const definitions = createWorkOrderHandoverActions(t)

function ids(role: Parameters<typeof accessForRole>[0], orderStatus: string, handedOverAt: string | null = null) {
  const record = { orderId: 'o1', orderStatus, handedOverAt }
  return filterEntityActions(definitions, accessForRole(role), record).map((action) => action.id)
}

describe('work order handover action (AUT-2650)', () => {
  it('is offered on a completed order that was not handed over, for the back office', () => {
    expect(ids('SALES', 'COMPLETED')).toEqual([ENTITY_ACTION_IDS.workOrderVehicleHandover])
    expect(ids('ADMIN', 'COMPLETED')).toEqual([ENTITY_ACTION_IDS.workOrderVehicleHandover])
  })

  it('is still offered once the order is invoiced (AUT-3325)', () => {
    expect(ids('SALES', 'INVOICED')).toEqual([ENTITY_ACTION_IDS.workOrderVehicleHandover])
    expect(ids('SALES', 'INVOICED', '2026-12-14T18:22:00.000Z')).not.toContain(ENTITY_ACTION_IDS.workOrderVehicleHandover)
  })

  it('is not offered to TECH', () => {
    expect(ids('TECH', 'COMPLETED')).toEqual([])
  })

  it.each(['SCHEDULED', 'INTAKE', 'IN_PROGRESS', 'CANCELLED'])('is not offered on a %s order', (status) => {
    expect(ids('SALES', status)).toEqual([])
  })

  it('is not offered again once the vehicle was handed over', () => {
    expect(ids('SALES', 'COMPLETED', '2026-12-14T18:22:00.000Z')).not.toContain(ENTITY_ACTION_IDS.workOrderVehicleHandover)
  })

  it('runs the page handler, or opens the order with the action id when the page is not open', () => {
    const record = { orderId: 'o1', orderStatus: 'COMPLETED', handedOverAt: null }
    const navigate = vi.fn()
    const handOver = vi.fn()
    const withPage: WorkOrderHandoverActionContext = { navigate, page: { handOver } }

    definitions[0].run(record, withPage)
    expect(handOver).toHaveBeenCalledWith('o1')
    expect(navigate).not.toHaveBeenCalled()

    definitions[0].run(record, { navigate })
    expect(navigate).toHaveBeenCalledWith(`/workshop/orders/o1?action=${ENTITY_ACTION_IDS.workOrderVehicleHandover}`)
  })

  it('offers the revert once handed over, also during rework and once invoiced, but not to TECH (AUT-3750, AUT-3325)', () => {
    const at = '2026-12-14T18:22:00.000Z'
    for (const status of ['COMPLETED', 'IN_PROGRESS', 'INVOICED']) {
      expect(ids('SALES', status, at)).toEqual([ENTITY_ACTION_IDS.workOrderVehicleHandoverRevert])
    }
    expect(ids('TECH', 'COMPLETED', at)).toEqual([])
  })

  it('runs the page revert, or opens the order with the revert action id', () => {
    const record = { orderId: 'o1', orderStatus: 'COMPLETED', handedOverAt: '2026-12-14T18:22:00.000Z' }
    const navigate = vi.fn()
    const revertHandover = vi.fn()

    definitions[1].run(record, { navigate, page: { revertHandover } })
    expect(revertHandover).toHaveBeenCalledWith('o1')
    expect(navigate).not.toHaveBeenCalled()

    definitions[1].run(record, { navigate })
    expect(navigate).toHaveBeenCalledWith(`/workshop/orders/o1?action=${ENTITY_ACTION_IDS.workOrderVehicleHandoverRevert}`)
  })
})
