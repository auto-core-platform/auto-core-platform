import { beforeEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import { runAfterSave } from './runAfterSave'

vi.mock('sonner', () => ({ toast: { error: vi.fn() } }))

describe('runAfterSave (AUT-2641)', () => {
  beforeEach(() => vi.clearAllMocks())

  it('saves first and then runs the action', async () => {
    const order: string[] = []
    const flush = vi.fn(async () => { order.push('flush'); return true })
    const action = vi.fn(async () => { order.push('action'); return 7 })

    const out = await runAfterSave(flush, action, 'blocked')

    expect(order).toEqual(['flush', 'action'])
    expect(out).toEqual({ ran: true, result: 7 })
    expect(toast.error).not.toHaveBeenCalled()
  })

  it('shows the reason and skips the action when saving fails', async () => {
    const action = vi.fn()

    const out = await runAfterSave(async () => false, action, 'Save failed')

    expect(out.ran).toBe(false)
    expect(action).not.toHaveBeenCalled()
    expect(toast.error).toHaveBeenCalledWith('Save failed')
  })

  it('stays quiet without a message, when flush already reported the reason', async () => {
    const out = await runAfterSave(async () => false, vi.fn())

    expect(out.ran).toBe(false)
    expect(toast.error).not.toHaveBeenCalled()
  })
})
