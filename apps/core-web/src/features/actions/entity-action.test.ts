import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { createElement } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { can } from '@/access/access'
import { accessForRole } from '@/access/test-access'
import deCommon from '../../../../../locales/de/common.json'
import { EntityActionConfirmHost } from './action-confirm-host'
import {
  ENTITY_ACTION_IDS,
  executeEntityAction,
  filterEntityActions,
  findEntityActionById,
  isRegisteredEntityActionId,
  isValidEntityActionId,
  REGISTERED_ENTITY_ACTION_IDS,
  resolveEntityActionChildren,
  toDataTableContextActions,
  type EntityActionDefinition,
} from './entity-action'
import { registeredAgentActions } from './registered-actions/agent.fixture'
import { registeredCustomersActions } from './registered-actions/customers.fixture'
import { registeredFinanceActions } from './registered-actions/finance.fixture'
import { registeredHrActions } from './registered-actions/hr.fixture'
import { registeredInventoryActions } from './registered-actions/inventory.fixture'
import { registeredLoanersActions } from './registered-actions/loaners.fixture'
import { registeredPurchasingActions } from './registered-actions/purchasing.fixture'
import { registeredSalesActions } from './registered-actions/sales.fixture'
import { registeredSettingsActions } from './registered-actions/settings.fixture'
import { registeredSharedActions } from './registered-actions/shared.fixture'
import { registeredTyresActions } from './registered-actions/tyres.fixture'
import { registeredVehicleStockActions } from './registered-actions/vehicle-stock.fixture'
import { registeredVehiclesActions } from './registered-actions/vehicles.fixture'
import { registeredWorkshopCheckInActions } from './registered-actions/workshop-check-in.fixture'
import { registeredWorkshopEstimatesActions } from './registered-actions/workshop-estimates.fixture'
import { registeredWorkshopPartsActions } from './registered-actions/workshop-parts.fixture'
import { registeredWorkshopActions } from './registered-actions/workshop.fixture'

/**
 * All registered actions, one file per domain. A new action factory goes into the file of its domain, sorted by
 * factory name, so parallel PRs do not meet in one long list. This list changes only for a new domain.
 */
const registeredActionsByDomain: (() => { id: string; destructive?: boolean; confirm?: unknown }[])[] = [
  registeredAgentActions,
  registeredCustomersActions,
  registeredFinanceActions,
  registeredHrActions,
  registeredInventoryActions,
  registeredLoanersActions,
  registeredPurchasingActions,
  registeredSalesActions,
  registeredSettingsActions,
  registeredSharedActions,
  registeredTyresActions,
  registeredVehicleStockActions,
  registeredVehiclesActions,
  registeredWorkshopCheckInActions,
  registeredWorkshopEstimatesActions,
  registeredWorkshopPartsActions,
  registeredWorkshopActions,
]

type RecordItem = { id: string; status: string }
type Context = { navigate: (path: string) => void }

const definitions: EntityActionDefinition<RecordItem, Context>[] = [
  {
    id: 'item.open',
    kind: 'navigate',
    label: 'Open',
    isAllowed: (access) => can(access, 'workshop.order.create'),
    isEnabled: () => true,
    run: (record, { navigate }) => navigate(`/items/${record.id}`),
  },
  {
    id: 'item.archive',
    kind: 'run',
    label: 'Archive',
    isAllowed: () => true,
    isEnabled: (record) => record.status === 'OPEN',
    run: vi.fn(),
  },
]

describe('entity action registry helpers', () => {
  afterEach(cleanup)

  it('filters actions by permission and enabled state', () => {
    const allowed = filterEntityActions(definitions, accessForRole('ADMIN'), { id: '1', status: 'OPEN' })
    expect(allowed.map((action) => action.id)).toEqual(['item.open', 'item.archive'])

    const mechanic = filterEntityActions(definitions, accessForRole('TECH'), { id: '1', status: 'OPEN' })
    expect(mechanic.map((action) => action.id)).toEqual(['item.archive'])

    const closed = filterEntityActions(definitions, accessForRole('ADMIN'), { id: '1', status: 'DONE' })
    expect(closed.map((action) => action.id)).toEqual(['item.open'])
  })

  it('maps registry actions to DataTable context menu actions and runs handlers', () => {
    const navigate = vi.fn()
    const record = { id: 'order-1', status: 'OPEN' }
    const menuActions = toDataTableContextActions(definitions, accessForRole('ADMIN'), record, { navigate })

    expect(menuActions.map((action) => action.label)).toEqual(['Open', 'Archive'])
    menuActions[0].onClick(record)
    expect(navigate).toHaveBeenCalledWith('/items/order-1')
  })

  it('validates <entity>.<action> ids (including multi-segment child ids) and enforces confirm on every destructive registry action', () => {
    expect(isValidEntityActionId(ENTITY_ACTION_IDS.customerDelete)).toBe(true)
    expect(isValidEntityActionId('workOrder.taskState.t1.done')).toBe(true)
    expect(isValidEntityActionId('delete')).toBe(false)
    expect(isValidEntityActionId('Customer.delete')).toBe(false)
    expect(isValidEntityActionId('customer.')).toBe(false)
    expect(isValidEntityActionId('customer..delete')).toBe(false)
    expect(isValidEntityActionId('.delete')).toBe(false)
    expect(isRegisteredEntityActionId(ENTITY_ACTION_IDS.workOrderJobCardPdf)).toBe(true)
    expect(isRegisteredEntityActionId('unknown.action')).toBe(false)

    const allRegistered = registeredActionsByDomain.flatMap((createActions) => createActions())

    expect(
      allRegistered.map((action) => action.id).sort(),
      'Every id in ENTITY_ACTION_IDS needs its action factory in exactly one registered-actions/<domain>.fixture.ts',
    ).toEqual([...REGISTERED_ENTITY_ACTION_IDS].sort())
    for (const action of allRegistered) {
      expect(isRegisteredEntityActionId(action.id)).toBe(true)
      if (action.destructive) {
        expect(action.confirm).toBeDefined()
      }
    }
  })

  // Catches a `?action=<child id>` link that runs a child without the parent's permission or status gate.
  it('finds a nested child by id and keeps the parent gate on it', () => {
    const run = vi.fn()
    const parent: EntityActionDefinition<RecordItem, Context> = {
      id: 'item.state',
      kind: 'run',
      label: 'State',
      isAllowed: (access) => can(access, 'stock.item.update'),
      isEnabled: (record) => record.status === 'OPEN',
      children: (record) => [
        {
          id: `item.state.${record.id}`,
          label: 'Row',
          children: [{ id: `item.state.${record.id}.done`, label: 'Done', run }],
        },
      ],
      run: vi.fn(),
    }
    const context = { navigate: vi.fn() }
    const open = { id: 'r1', status: 'OPEN' }

    const leaf = findEntityActionById([parent], 'item.state.r1.done', open, context)
    expect(leaf?.id).toBe('item.state.r1.done')
    expect(leaf?.isAllowed(accessForRole('ADMIN'))).toBe(true)
    expect(leaf?.isAllowed(accessForRole('SALES'))).toBe(false)
    expect(leaf?.isEnabled({ id: 'r1', status: 'DONE' })).toBe(false)
    leaf?.run(open, context)
    expect(run).toHaveBeenCalledWith(open, context)

    expect(findEntityActionById([parent], 'item.state', open, context)).toBe(parent)
    expect(findEntityActionById([parent], 'item.state.r2.done', open, context)).toBeNull()
    expect(findEntityActionById([parent], 'other.action', open, context)).toBeNull()
  })

  it('resolves static and function children definitions', () => {
    const record = { id: '1', status: 'OPEN' }
    const context = { navigate: vi.fn() }
    const child = { id: 'item.child', label: 'Child', run: vi.fn() }

    expect(resolveEntityActionChildren([child], record, context)).toEqual([child])
    expect(resolveEntityActionChildren(() => [child], record, context)).toEqual([child])
    expect(resolveEntityActionChildren(undefined, record, context)).toBeUndefined()
  })

  it('opens the shared confirm host for actions with confirm; Cancel skips run and Confirm calls run once', () => {
    const windowConfirm = vi.spyOn(window, 'confirm')
    const run = vi.fn()
    const destructiveAction: EntityActionDefinition<RecordItem, Context> = {
      id: 'item.delete',
      kind: 'run',
      label: 'Delete item',
      destructive: true,
      confirm: {
        title: 'Eintrag löschen',
        description: 'Diesen Eintrag wirklich löschen?',
      },
      isAllowed: () => true,
      isEnabled: () => true,
      run,
    }

    render(createElement(EntityActionConfirmHost))

    act(() => {
      executeEntityAction(destructiveAction, { id: '1', status: 'OPEN' }, { navigate: vi.fn() })
    })
    expect(run).not.toHaveBeenCalled()
    expect(windowConfirm).not.toHaveBeenCalled()
    expect(screen.getByRole('alertdialog')).toHaveTextContent('Diesen Eintrag wirklich löschen?')

    fireEvent.click(screen.getByRole('button', { name: deCommon.actions.cancel }))
    expect(run).not.toHaveBeenCalled()
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()

    act(() => {
      executeEntityAction(destructiveAction, { id: '1', status: 'OPEN' }, { navigate: vi.fn() })
    })
    fireEvent.click(screen.getByRole('button', { name: deCommon.actions.confirm }))
    expect(run).toHaveBeenCalledTimes(1)
    expect(windowConfirm).not.toHaveBeenCalled()
    windowConfirm.mockRestore()
  })
})
