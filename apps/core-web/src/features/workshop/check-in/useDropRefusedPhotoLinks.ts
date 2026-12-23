import { useEffect } from 'react'
import { withoutMedia, type CheckInDraftSnapshot } from './check-in-draft'

/**
 * A refused photo never reaches the server. A damage marker that still named it would keep the
 * draft unsent for good, so the link goes as soon as the refusal is known.
 */
export function useDropRefusedPhotoLinks(
  draft: CheckInDraftSnapshot | null,
  refusedIds: string[],
  patchDraft: (patch: Partial<CheckInDraftSnapshot>) => void,
) {
  useEffect(() => {
    if (!draft) return
    const cleaned = withoutMedia(draft, refusedIds)
    if (cleaned !== draft) patchDraft({ damage_markers: cleaned.damage_markers })
  }, [draft, refusedIds, patchDraft])
}
