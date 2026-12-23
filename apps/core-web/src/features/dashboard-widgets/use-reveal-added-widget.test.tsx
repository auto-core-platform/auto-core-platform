import { renderHook } from '@testing-library/react'
import { toast } from 'sonner'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useRevealAddedWidget } from './use-reveal-added-widget'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), dismiss: vi.fn() } }))

const DESKTOP_WIDTH = window.innerWidth

function announceAt(width: number) {
  window.innerWidth = width
  const { result } = renderHook(() => useRevealAddedWidget([]))
  result.current.announce('new-widget')
  return vi.mocked(toast.success).mock.calls[0]?.[1]
}

describe('useRevealAddedWidget toast position (AUT-2855)', () => {
  afterEach(() => {
    window.innerWidth = DESKTOP_WIDTH
    vi.mocked(toast.success).mockClear()
  })

  it('WHEN a widget is added on a phone THEN the toast is at the top, clear of the new card', () => {
    expect(announceAt(375)?.position).toBe('top-center')
  })

  it('WHEN a widget is added on a desktop THEN the toast keeps the default position', () => {
    expect(announceAt(1280)?.position).toBeUndefined()
  })
})
