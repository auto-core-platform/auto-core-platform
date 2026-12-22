import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { CheckInDamageMarker } from '@/api/workshop-check-in'
import { generateId } from '@/lib/id'
import { toastSuccessWithUndo } from '@/lib/toast-actions'
import type { CheckInDraftPatch } from './check-in-draft'
import type { CheckInDamageType, CheckInZoneId } from './check-in-zones'

type DamageForm = {
  zoneId: CheckInZoneId | null
  damageType: CheckInDamageType | null
  note: string
  mediaIds: string[]
  editingId: string | null
}

const EMPTY_FORM: DamageForm = {
  zoneId: null,
  damageType: null,
  note: '',
  mediaIds: [],
  editingId: null,
}

/** Which required choice is still missing before a damage can be saved. */
function missingChoiceKey(form: DamageForm) {
  if (!form.zoneId && !form.damageType) return 'checkIn.damage.reasonBoth' as const
  if (!form.zoneId) return 'checkIn.damage.reasonZone' as const
  if (!form.damageType) return 'checkIn.damage.reasonType' as const
  return null
}

/** Form state of the damage list: add, edit, remove with undo. */
export function useCheckInDamageEditor({
  markers,
  onPatch,
}: {
  markers: CheckInDamageMarker[]
  onPatch: (patch: CheckInDraftPatch) => void
}) {
  const { t } = useTranslation('workshop')
  const [form, setForm] = useState<DamageForm>(EMPTY_FORM)
  const removedPhotoIdsRef = useRef(new Set<string>())

  const update = (changes: Partial<DamageForm>) =>
    setForm((previous) => ({ ...previous, ...changes }))

  const reset = () => setForm(EMPTY_FORM)

  const save = () => {
    const { zoneId, damageType, editingId } = form
    if (!zoneId || !damageType) return
    const marker: CheckInDamageMarker = {
      id: editingId ?? generateId(),
      zone_id: zoneId,
      type: damageType,
      note: form.note.trim(),
      media_ids: form.mediaIds.filter((id) => !removedPhotoIdsRef.current.has(id)),
    }
    onPatch((draft) => ({
      damage_markers: editingId
        ? draft.damage_markers.map((entry) => (entry.id === editingId ? marker : entry))
        : [...draft.damage_markers, marker],
    }))
    reset()
  }

  const edit = (marker: CheckInDamageMarker) =>
    setForm({
      zoneId: marker.zone_id as CheckInZoneId,
      damageType: marker.type as CheckInDamageType,
      note: marker.note,
      mediaIds: marker.media_ids,
      editingId: marker.id,
    })

  const restore = (marker: CheckInDamageMarker, index: number) =>
    onPatch((draft) => {
      const next = [...draft.damage_markers]
      next.splice(index, 0, {
        ...marker,
        media_ids: marker.media_ids.filter((id) => !removedPhotoIdsRef.current.has(id)),
      })
      return { damage_markers: next }
    })

  const remove = (id: string) => {
    const index = markers.findIndex((marker) => marker.id === id)
    if (index < 0) return
    const removed = markers[index]
    if (form.editingId === id) reset()
    onPatch((draft) => ({
      damage_markers: draft.damage_markers.filter((marker) => marker.id !== id),
    }))
    toastSuccessWithUndo(t('checkIn.damage.removed'), t('checkIn.damage.undo'), () =>
      restore(removed, index),
    )
  }

  const togglePhoto = (mediaId: string) =>
    setForm((previous) => ({
      ...previous,
      mediaIds: previous.mediaIds.includes(mediaId)
        ? previous.mediaIds.filter((id) => id !== mediaId)
        : [...previous.mediaIds, mediaId],
    }))

  const selectPhoto = (mediaId: string) =>
    setForm((previous) =>
      previous.mediaIds.includes(mediaId)
        ? previous
        : { ...previous, mediaIds: [...previous.mediaIds, mediaId] },
    )

  const deselectPhoto = (mediaId: string) =>
    setForm((previous) => ({
      ...previous,
      mediaIds: previous.mediaIds.filter((id) => id !== mediaId),
    }))

  /** A deleted photo leaves the form and every damage marker, also one saved while the delete ran. */
  const dropPhoto = (mediaId: string) => {
    removedPhotoIdsRef.current.add(mediaId)
    deselectPhoto(mediaId)
    onPatch((draft) => {
      if (!draft.damage_markers.some((marker) => marker.media_ids.includes(mediaId))) return null
      return {
        damage_markers: draft.damage_markers.map((marker) => ({
          ...marker,
          media_ids: marker.media_ids.filter((id) => id !== mediaId),
        })),
      }
    })
  }

  const reasonKey = missingChoiceKey(form)

  return {
    form,
    reason: reasonKey ? t(reasonKey) : null,
    update,
    reset,
    save,
    edit,
    remove,
    togglePhoto,
    selectPhoto,
    deselectPhoto,
    dropPhoto,
  }
}

export type CheckInDamageEditor = ReturnType<typeof useCheckInDamageEditor>
