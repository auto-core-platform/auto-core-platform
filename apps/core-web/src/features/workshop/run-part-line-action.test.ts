import { beforeEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import { PART_LINE_UNDO_MS, runPartLineAction } from './run-part-line-action'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

function clickUndo(options: unknown) {
  const action = (options as { action: { onClick: (event: unknown) => void } }).action
  action.onClick({})
}

const undoOf = (run: () => Promise<unknown>) => ({ label: 'Rückgängig', run, done: 'Zurückgenommen', failed: 'Fehler' })

describe('runPartLineAction (AUT-2708)', () => {
  beforeEach(() => vi.clearAllMocks())

  it('offers "Rückgängig" for about 10 seconds and sends one undo per click on the action', async () => {
    const run = vi.fn().mockResolvedValue({})
    await runPartLineAction(() => Promise.resolve(), 'Teil entnommen.', 'Fehlgeschlagen', undoOf(run))

    const [message, options] = vi.mocked(toast.success).mock.calls[0]!
    expect(message).toBe('Teil entnommen.')
    expect(options).toMatchObject({ duration: PART_LINE_UNDO_MS, action: { label: 'Rückgängig' } })
    expect(PART_LINE_UNDO_MS).toBe(10_000)
    ;clickUndo(options)
    await vi.waitFor(() => expect(toast.success).toHaveBeenCalledWith('Zurückgenommen'))
    expect(run).toHaveBeenCalledTimes(1)
  })

  it('shows the undo error when the counter-booking is refused', async () => {
    const run = vi.fn().mockRejectedValue(new Error('409'))
    await runPartLineAction(() => Promise.resolve(), 'ok', 'x', undoOf(run))
    ;clickUndo(vi.mocked(toast.success).mock.calls[0]![1])
    await vi.waitFor(() => expect(toast.error).toHaveBeenCalledWith('Fehler'))
  })

  it('shows no undo when the action fails or none is given', async () => {
    await runPartLineAction(() => Promise.reject(new Error('x')), 'ok', 'Fehlgeschlagen', undoOf(vi.fn()))
    expect(toast.success).not.toHaveBeenCalled()
    expect(toast.error).toHaveBeenCalledWith('Fehlgeschlagen')
    await runPartLineAction(() => Promise.resolve(), 'Storniert.', 'x')
    expect(toast.success).toHaveBeenCalledWith('Storniert.')
  })
})
