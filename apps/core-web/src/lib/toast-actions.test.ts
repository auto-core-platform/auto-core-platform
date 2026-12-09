// @vitest-environment node
import { toast } from 'sonner'
import deCommon from '../../../../locales/de/common.json'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  UNDO_TOAST_DURATION_MS,
  toastSuccessWithOpen,
  toastSuccessWithOpenAnd,
  toastSuccessWithUndo,
} from './toast-actions'

vi.mock('sonner', () => ({
  toast: {
    success: vi.fn(),
  },
}))

describe('toastSuccessWithOpen', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('shows a success toast whose Open action runs the given callback', () => {
    const onOpen = vi.fn()

    toastSuccessWithOpen('Customer created', onOpen)

    expect(toast.success).toHaveBeenCalledWith('Customer created', {
      action: { label: deCommon.actions.open, onClick: onOpen },
    })
    const [, toastOptions] = vi.mocked(toast.success).mock.calls[0] as unknown as [
      string,
      { action: { onClick: () => void } },
    ]
    toastOptions.action.onClick()
    expect(onOpen).toHaveBeenCalledTimes(1)
  })
})

describe('toastSuccessWithOpenAnd', () => {
  it('shows Open plus a second next-step action, each running its own callback', () => {
    const onOpen = vi.fn()
    const onNext = vi.fn()

    toastSuccessWithOpenAnd('Vehicle created', onOpen, { label: 'Service order', onClick: onNext })

    const [message, options] = vi.mocked(toast.success).mock.calls.at(-1) as unknown as [
      string,
      { action: { label: string; onClick: () => void }; cancel: { label: string; onClick: () => void } },
    ]
    expect(message).toBe('Vehicle created')
    expect(options.action.label).toBe(deCommon.actions.open)
    expect(options.cancel.label).toBe('Service order')
    options.cancel.onClick()
    expect(onNext).toHaveBeenCalledTimes(1)
    expect(onOpen).not.toHaveBeenCalled()
  })
})

describe('toastSuccessWithUndo', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('shows a ~6s success toast with an Undo action after a committed edit', () => {
    const onUndo = vi.fn()

    toastSuccessWithUndo('Internal notes saved', 'Undo', onUndo)

    expect(toast.success).toHaveBeenCalledWith('Internal notes saved', {
      duration: UNDO_TOAST_DURATION_MS,
      action: { label: 'Undo', onClick: onUndo },
    })
  })
})
