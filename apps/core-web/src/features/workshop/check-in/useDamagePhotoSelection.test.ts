// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { CheckInQueuedPhotoRecord } from './check-in-offline-store'
import { useDamagePhotoSelection } from './useDamagePhotoSelection'

const refused = [{ clientUploadId: 'refused' } as CheckInQueuedPhotoRecord]

describe('useDamagePhotoSelection', () => {
  it('drops a refused photo for good when it is removed; the retake is the only selection', () => {
    const onRemove = vi.fn()
    const { result, rerender } = renderHook(
      ({ photos }) => useDamagePhotoSelection({ photos, onRemove }),
      { initialProps: { photos: [] as CheckInQueuedPhotoRecord[] } },
    )

    act(() => result.current.select('refused'))
    rerender({ photos: refused })
    expect(result.current.selectedIds).toEqual([])

    act(() => result.current.removeRejected())
    rerender({ photos: [] })
    act(() => result.current.select('retake'))

    expect(onRemove).toHaveBeenCalledTimes(1)
    expect(result.current.selectedIds).toEqual(['retake'])
  })

  it('toggles and clears the selection', () => {
    const { result } = renderHook(() => useDamagePhotoSelection({ photos: [], onRemove: vi.fn() }))

    act(() => result.current.toggle('a'))
    act(() => result.current.toggle('b'))
    act(() => result.current.toggle('a'))
    expect(result.current.selectedIds).toEqual(['b'])

    act(() => result.current.clear())
    expect(result.current.selectedIds).toEqual([])
  })
})
