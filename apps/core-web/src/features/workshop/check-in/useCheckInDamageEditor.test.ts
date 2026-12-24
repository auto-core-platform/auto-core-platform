import { act, renderHook } from '@testing-library/react'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import type { CheckInDamageMarker } from '@/api/workshop-check-in'
import type { CheckInDraftPatch, CheckInDraftSnapshot } from './check-in-draft'
import { useCheckInDamageEditor } from './useCheckInDamageEditor'

vi.mock('@/lib/toast-actions', () => ({ toastSuccessWithUndo: vi.fn() }))

function useEditorWithDraft() {
  const [markers, setMarkers] = useState<CheckInDamageMarker[]>([])
  const onPatch = (patch: CheckInDraftPatch) =>
    setMarkers((current) => {
      const draft = { damage_markers: current } as CheckInDraftSnapshot
      const changes = typeof patch === 'function' ? patch(draft) : patch
      return changes?.damage_markers ?? current
    })
  return { markers, editor: useCheckInDamageEditor({ markers, onPatch, rejected: { photos: [], onRemove: vi.fn() } }) }
}

describe('AUT-3908: damage editor and a pending photo removal', () => {
  it('drops the photo from a damage that was saved while the photo was being deleted', () => {
    const { result } = renderHook(useEditorWithDraft)
    act(() => result.current.editor.update({ zoneId: 'FRONT_BUMPER', damageType: 'SCRATCH' }))
    act(() => result.current.editor.selectPhoto('photo-a'))
    // What the step holds while the delete request is on its way.
    const atTap = result.current.editor
    act(() => result.current.editor.save())
    expect(result.current.markers[0].media_ids).toEqual(['photo-a'])

    act(() => atTap.dropPhoto('photo-a'))
    expect(result.current.markers[0].media_ids).toEqual([])
  })

  it('never saves a removed photo', () => {
    const { result } = renderHook(useEditorWithDraft)
    act(() => result.current.editor.dropPhoto('photo-a'))
    act(() => result.current.editor.update({ zoneId: 'ROOF', damageType: 'DENT' }))
    act(() => result.current.editor.selectPhoto('photo-a'))
    act(() => result.current.editor.save())
    expect(result.current.markers[0].media_ids).toEqual([])
  })

  it('leaves out a selected photo that is gone, and keeps the links a damage already had', () => {
    const rejected = { photos: [], onRemove: vi.fn() }
    const marker: CheckInDamageMarker = { id: 'marker-1', zone_id: 'ROOF', type: 'DENT', note: '', media_ids: ['linked'] }
    const onPatch = vi.fn()
    const { result } = renderHook(() =>
      useCheckInDamageEditor({ markers: [marker], onPatch, rejected, isPhotoAvailable: () => false }),
    )
    act(() => result.current.edit(marker))
    act(() => result.current.selectPhoto('gone'))
    act(() => result.current.save())
    const patch = onPatch.mock.lastCall?.[0] as (draft: CheckInDraftSnapshot) => Partial<CheckInDraftSnapshot>
    expect(patch({ damage_markers: [marker] } as CheckInDraftSnapshot).damage_markers?.[0].media_ids).toEqual(['linked'])
  })
})
