// @vitest-environment jsdom
import { act, renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { WorkshopCheckIn } from '@/api/workshop-check-in'
import { draftFromCheckIn, type CheckInDraftSnapshot } from './check-in-draft'
import { useCheckInOffline } from './useCheckInOffline'

const store = vi.hoisted(() => ({ load: vi.fn(), photos: vi.fn(), deleteDraft: vi.fn(), clearPhotos: vi.fn() }))

vi.mock('@/api/auth-session', () => ({
  useAuthSession: () => ({ data: { userId: 'user-1', activeTenant: { id: 'tenant-1' }, activeSiteId: 'site-1' } }),
}))

vi.mock('./check-in-offline-store', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./check-in-offline-store')>()),
  loadCheckInOfflineDraft: store.load,
  deleteCheckInOfflineDraft: store.deleteDraft,
  clearQueuedPhotosForScope: store.clearPhotos,
  listQueuedPhotosForScope: store.photos,
  listAllQueuedPhotos: vi.fn().mockResolvedValue([]),
  reconcileStaleUploadingPhotos: vi.fn().mockResolvedValue(undefined),
}))

vi.mock('./check-in-offline-photo-queue', () => ({ processCheckInPhotoQueue: vi.fn(), flushPhotoQueueRetries: vi.fn() }))

const marker = { id: 'marker-1', zone_id: 'front', type: 'DENT', note: 'Beule', media_ids: [] as string[] }

/** The server after our save: revision 2, the damage without its photo. */
const checkIn = {
  id: 'check-in-1',
  workshop_order_id: 'order-1',
  status: 'DRAFT',
  revision: 2,
  condition_json: { schema_version: 1, tyre_season: 'UNKNOWN', exterior_notes: '', interior_notes: '' },
  damage_markers_json: [marker],
  items_left: 'Kindersitz',
  key_count: 0,
  warning_lights: [],
  odometer: 100,
  fuel_level: 50,
} as unknown as WorkshopCheckIn

const completedCheckIn = { ...checkIn, status: 'COMPLETED' } as WorkshopCheckIn
const saved = draftFromCheckIn(checkIn)
const withPhoto = { ...saved, damage_markers: [{ ...saved.damage_markers[0], media_ids: ['photo-1'] }] }

/** Opens the page with a draft stored on revision 1, before the answer to its save arrived. */
function reopen(draft: CheckInDraftSnapshot, queuedPhotoIds: string[] = [], { completed = false, dirty = true } = {}) {
  store.load.mockImplementation(async (scope: unknown) => ({ scope, draft, dirty, serverBaseRevision: 1, updatedAt: Date.now() }))
  store.photos.mockResolvedValue(queuedPhotoIds.map((clientUploadId) => ({ clientUploadId, byteSize: 1, status: 'pending' })))
  const onApplyLocalDraft = vi.fn()
  const onHydrateConflict = vi.fn()
  const onCompletedRemotely = vi.fn()
  const { result } = renderHook(() =>
    useCheckInOffline({
      orderId: 'order-1',
      checkIn: completed ? completedCheckIn : checkIn,
      draft: saved,
      serverRevision: 2,
      readOnly: completed,
      onApplyLocalDraft,
      onHydrateConflict,
      onRevisionSynced: vi.fn(),
      onRefreshRevision: vi.fn(),
      onPhotoUploaded: vi.fn(),
      onCompletedRemotely,
    }),
  )
  return { onApplyLocalDraft, onHydrateConflict, onCompletedRemotely, result }
}

describe('useCheckInOffline after a reload during a save', () => {
  beforeEach(() => vi.clearAllMocks())

  it('continues on the server revision when the server already holds the stored draft', async () => {
    const { onApplyLocalDraft, onHydrateConflict } = reopen(saved)
    await waitFor(() => expect(onApplyLocalDraft).toHaveBeenCalledWith(saved, 2))
    expect(onHydrateConflict).not.toHaveBeenCalled()
  })

  it('keeps the link to a photo that still waits, without a conflict', async () => {
    const { onApplyLocalDraft, onHydrateConflict } = reopen(withPhoto, ['photo-1'])
    await waitFor(() => expect(onApplyLocalDraft).toHaveBeenCalledWith(withPhoto, 2))
    expect(onHydrateConflict).not.toHaveBeenCalled()
  })

  it.each([
    ['other content', { ...saved, items_left: 'Koffer' }],
    ['a link to a photo that is not waiting here', withPhoto],
  ])('still reports the conflict for %s', async (_name, draft) => {
    const { onApplyLocalDraft, onHydrateConflict } = reopen(draft)
    await waitFor(() => expect(onHydrateConflict).toHaveBeenCalledWith({ draft, serverBaseRevision: 1, serverRevision: 2 }))
    expect(onApplyLocalDraft).not.toHaveBeenCalled()
  })
})

it.each([
  ['keeps the queued photos when only the draft is discarded', undefined, 0],
  ['deletes them with the draft of a completed check-in', { withPhotos: true }, 1],
])('%s', async (_name, options, deletions) => {
  vi.clearAllMocks()
  const { result, onApplyLocalDraft } = reopen(saved, ['photo-1'])
  await waitFor(() => expect(onApplyLocalDraft).toHaveBeenCalled())
  await act(() => result.current.discardLocalDraft(options))

  expect(store.deleteDraft).toHaveBeenCalledTimes(1)
  expect(store.clearPhotos).toHaveBeenCalledTimes(deletions)
})

describe('a check-in that is already completed when the page loads', () => {
  beforeEach(() => vi.clearAllMocks())
  const unsent = { ...saved, items_left: 'Koffer' }

  it.each([
    ['queued photos', saved, ['photo-1'], false],
    ['an unsent draft', unsent, [], true],
  ])('offers to discard %s', async (_name, draft, photos, dirty) => {
    const { onCompletedRemotely } = reopen(draft, photos, { completed: true, dirty })
    await waitFor(() => expect(onCompletedRemotely).toHaveBeenCalledTimes(1))
  })

  it.each([
    ['nothing is left', saved, false],
    ['the server holds the stored draft', saved, true],
  ])('says nothing when %s', async (_name, draft, dirty) => {
    const { onCompletedRemotely } = reopen(draft, [], { completed: true, dirty })
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)))
    expect(onCompletedRemotely).not.toHaveBeenCalled()
  })

  it('opens the dialog from the retry button, because nothing can be uploaded', async () => {
    const { onCompletedRemotely, result } = reopen(saved, [], { completed: true, dirty: false })
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)))
    act(() => result.current.retryFailedUploads())
    expect(onCompletedRemotely).toHaveBeenCalledTimes(1)
  })
})
