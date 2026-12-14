import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { TFunction } from 'i18next'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { accessForRole } from '@/access/test-access'
import { mapRegistryActionsToPalette } from '@/components/global-search/global-search-context-actions'
import { registerGermanUiForTests } from '@/test/german-ui'
import { EntityActionConfirmHost } from './action-confirm-host'
import { executeEntityAction } from './entity-action'
import {
  createHrLeaveApproveAction,
  createHrLeaveRejectAction,
  type HrLeaveDecisionRecord,
} from './hr-leave-decision-actions'

registerGermanUiForTests()
afterEach(cleanup)

const t = ((key: string) => key) as unknown as TFunction<'hr'>
const open: HrLeaveDecisionRecord = { id: 'leave-1', summary: 'Max Muster, 09.12.2026–11.12.2026', open: true }

describe('AUT-1425 approve/reject registry actions', () => {
  it('are listed in Cmd+K for managers on an open request, in this order', () => {
    const context = { onApprove: vi.fn(), onReject: vi.fn() }
    const items = mapRegistryActionsToPalette(
      [createHrLeaveApproveAction(t), createHrLeaveRejectAction(t)],
      accessForRole('ADMIN'),
      open,
      context,
      () => 'desc',
    )
    expect(items.map((item) => item.id)).toEqual(['hrLeave.approve', 'hrLeave.reject'])
  })

  it('are hidden for roles without HR management and disabled once decided', () => {
    const approve = createHrLeaveApproveAction(t)
    expect(approve.isAllowed(accessForRole('SALES'))).toBe(false)
    expect(approve.isAllowed(accessForRole('ADMIN'))).toBe(true)
    expect(approve.isEnabled({ ...open, open: false })).toBe(false)
    expect(createHrLeaveRejectAction(t).isEnabled({ ...open, open: false })).toBe(false)
  })

  it('approve runs without a question', () => {
    const onApprove = vi.fn()
    executeEntityAction(createHrLeaveApproveAction(t), open, { onApprove, onReject: vi.fn() })
    expect(onApprove).toHaveBeenCalledWith('leave-1')
  })

  it('reject asks for a required reason before it runs', async () => {
    const onReject = vi.fn()
    render(<EntityActionConfirmHost />)
    executeEntityAction(createHrLeaveRejectAction(t), open, { onApprove: vi.fn(), onReject })

    const confirm = await screen.findByRole('button', { name: 'leave.pending.reject' })
    expect((confirm as HTMLButtonElement).disabled).toBe(true)
    fireEvent.change(screen.getByLabelText('leave.pending.rejectReasonLabel'), { target: { value: ' Besetzung ' } })
    expect((confirm as HTMLButtonElement).disabled).toBe(false)
    fireEvent.click(confirm)
    await waitFor(() => expect(onReject).toHaveBeenCalledWith('leave-1', 'Besetzung'))
  })
})
