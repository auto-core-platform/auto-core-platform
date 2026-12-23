import { renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { CheckInDraftSnapshot } from './check-in-draft'
import { useDropRefusedPhotoLinks } from './useDropRefusedPhotoLinks'

const draft = {
  damage_markers: [{ id: 'm', zone_id: 'ROOF', type: 'DENT', note: '', media_ids: ['ok', 'refused'] }],
} as unknown as CheckInDraftSnapshot

describe('useDropRefusedPhotoLinks', () => {
  it('unlinks a refused photo from the damage markers', () => {
    const patchDraft = vi.fn()
    renderHook(() => useDropRefusedPhotoLinks(draft, ['refused'], patchDraft))

    expect(patchDraft).toHaveBeenCalledWith({
      damage_markers: [expect.objectContaining({ media_ids: ['ok'] })],
    })
  })

  it('leaves the draft alone while no linked photo was refused', () => {
    const patchDraft = vi.fn()
    renderHook(() => useDropRefusedPhotoLinks(draft, [], patchDraft))
    renderHook(() => useDropRefusedPhotoLinks(null, ['refused'], patchDraft))

    expect(patchDraft).not.toHaveBeenCalled()
  })
})
