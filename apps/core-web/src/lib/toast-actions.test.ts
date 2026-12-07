// @vitest-environment node
import { toast } from 'sonner'
import deCommon from '../../../../locales/de/common.json'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  UNDO_TOAST_DURATION_MS,
  toastSuccessWithOpen,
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
