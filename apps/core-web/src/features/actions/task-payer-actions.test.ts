import { describe, expect, it, vi } from 'vitest'

import { accessForRole } from '@/access/test-access'
import { resolveEntityActionChildren } from './entity-action'
import { createTaskPayerAction } from './task-payer-actions'

const labels = { action: 'Change payer', reset: 'Use proposal' }
const tasks = [
  { id: 'task-1', title: 'Gearbox', cost_bearer: 'WARRANTY' as const },
  { id: 'task-2', title: 'Oil', cost_bearer: 'CUSTOMER' as const },
]
const options = {
  possible_payers: [
    { id: 'ins', name: 'Insurer' },
    { id: 'maker', name: 'Maker' },
  ],
  recall_proposals: [],
  task_payers: [{ task_id: 'task-1', payer_customer_id: 'ins', payer_name: 'Insurer' }],
}
const record = { id: 'wo-1' }

describe('createTaskPayerAction (AUT-4587)', () => {
  it('lists warranty and goodwill tasks, offers the marked payers and the reset, and runs the update', async () => {
    const updatePayer = vi.fn()
    const context = { updatePayer }
    const action = createTaskPayerAction(tasks, false, options, labels)

    const taskChildren = resolveEntityActionChildren(action.children, record, context) ?? []
    expect(taskChildren.map((child) => child.label)).toEqual(['Gearbox'])
    const leaves = resolveEntityActionChildren(taskChildren[0]?.children, record, context) ?? []
    expect(leaves.map((leaf) => [leaf.label, leaf.isEnabled?.(record)])).toEqual([
      ['Insurer', false],
      ['Maker', true],
      ['Use proposal', true],
    ])
    await leaves[1]?.run?.(record, context)
    await leaves[2]?.run?.(record, context)
    expect(updatePayer.mock.calls).toEqual([
      ['task-1', 'maker'],
      ['task-1', null],
    ])
  })

  it('is closed to roles that cannot manage tasks, while locked and without a warranty task', () => {
    const action = createTaskPayerAction(tasks, false, options, labels)
    expect(action.isAllowed(accessForRole('ADMIN'))).toBe(true)
    expect(action.isAllowed(accessForRole('TECH'))).toBe(false)
    expect(action.isEnabled(record)).toBe(true)
    expect(createTaskPayerAction(tasks, true, options, labels).isEnabled(record)).toBe(false)
    expect(createTaskPayerAction(tasks.slice(1), false, options, labels).isEnabled(record)).toBe(false)
  })
})
