import type { TFunction } from 'i18next'
import { describe, expect, it, vi } from 'vitest'

import { accessForRole } from '@/access/test-access'
import {
  agentProposalBatchChildId,
  createAgentProposalBatchActions,
  type AgentProposalBatchRecord,
} from './agent-proposal-actions'
import { ENTITY_ACTION_IDS, executeEntityAction, findEntityActionById } from './entity-action'

const t = ((key: string) => key) as unknown as TFunction<'agent'>
const [batchApprove, clearSelection] = createAgentProposalBatchActions(t)
const record: AgentProposalBatchRecord = {
  selection: ['p-1'],
  groups: [{ key: 'order-1', label: 'WO-2026-0001', ids: ['p-1', 'p-2'] }],
}
const empty: AgentProposalBatchRecord = { selection: [], groups: [] }

describe('agentProposal.batchApprove registry action', () => {
  it.each([
    ['OWNER', true],
    ['ADMIN', true],
    ['SALES', false],
    ['TECH', false],
    ['ACCOUNTING', false],
    ['DEMO', false],
  ] as const)('role matrix: %s allowed=%s (same permission as the apply endpoint)', (role, allowed) => {
    expect(batchApprove.isAllowed(accessForRole(role))).toBe(allowed)
    expect(clearSelection.isAllowed(accessForRole(role))).toBe(allowed)
  })

  it('is enabled only with a selection or a group', () => {
    expect(batchApprove.isEnabled(record)).toBe(true)
    expect(batchApprove.isEnabled({ ...empty, groups: record.groups })).toBe(true)
    expect(batchApprove.isEnabled(empty)).toBe(false)
    expect(clearSelection.isEnabled(empty)).toBe(false)
  })

  it('runs the selection and each group through one approve call', () => {
    const context = { approve: vi.fn(), clearSelection: vi.fn() }
    const selection = findEntityActionById(
      [batchApprove],
      agentProposalBatchChildId('selection'),
      record,
      context,
    )
    const group = findEntityActionById(
      [batchApprove],
      agentProposalBatchChildId('order-1'),
      record,
      context,
    )
    executeEntityAction(selection!, record, context)
    executeEntityAction(group!, record, context)
    expect(context.approve).toHaveBeenNthCalledWith(1, ['p-1'])
    expect(context.approve).toHaveBeenNthCalledWith(2, ['p-1', 'p-2'])
  })

  it('clears the selection', () => {
    const context = { approve: vi.fn(), clearSelection: vi.fn() }
    executeEntityAction(clearSelection, record, context)
    expect(context.clearSelection).toHaveBeenCalledTimes(1)
    expect(clearSelection.id).toBe(ENTITY_ACTION_IDS.agentProposalClearSelection)
  })
})
