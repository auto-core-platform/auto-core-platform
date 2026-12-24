// @vitest-environment jsdom
import { act, renderHook, waitFor } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import type { WorkshopCheckIn } from '@/api/workshop-check-in'
import { draftFromCheckIn } from './check-in-draft'
import { useCheckInOffline } from './useCheckInOffline'

const mocks = vi.hoisted(() => ({ upload: vi.fn(), rows: new Map<string, Record<string, unknown>>() }))
vi.mock('@/api/auth-session', () => {
  const session = { data: { userId: 'user-1', activeTenant: { id: 'tenant-1' }, activeSiteId: 'site-1' } }
  return { useAuthSession: () => session }
})
vi.mock('@/api/workshop-check-in', () => ({ uploadWorkshopCheckInMedia: mocks.upload, fetchWorkshopCheckInRecord: vi.fn() }))
vi.mock('./check-in-offline-store', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./check-in-offline-store')>()),
  loadCheckInOfflineDraft: vi.fn().mockResolvedValue(null),
  reconcileStaleUploadingPhotos: vi.fn().mockResolvedValue(undefined),
  listAllQueuedPhotos: vi.fn().mockResolvedValue([]),
  clearPhotoQueueRetryDelays: vi.fn().mockResolvedValue(undefined),
  listQueuedPhotosForScope: async () => [...mocks.rows.values()],
  upsertQueuedPhoto: async (row: { clientUploadId: string }) => void mocks.rows.set(row.clientUploadId, row),
  deleteQueuedPhoto: async (id: string) => void mocks.rows.delete(id),
}))

const checkIn = {
  id: 'check-in-1', workshop_order_id: 'order-1', status: 'DRAFT', revision: 1,
  condition_json: { schema_version: 1, tyre_season: 'UNKNOWN', exterior_notes: '', interior_notes: '' },
  damage_markers_json: [], items_left: '', key_count: 0, warning_lights: [], odometer: 100, fuel_level: 50,
} as unknown as WorkshopCheckIn

it.each([401, 403])('says why the uploads stopped after a %s, until the retry goes through', async (status) => {
  mocks.rows.clear()
  for (const id of ['photo-1', 'photo-2']) {
    mocks.rows.set(id, { clientUploadId: id, fileName: 'a.jpg', mimeType: 'image/jpeg', blob: new Blob(['a']), status: 'queued', attempts: 0, nextRetryAt: null, createdAt: 1 })
  }
  mocks.upload.mockReset()
  mocks.upload.mockRejectedValue(Object.assign(new Error('refused'), { status }))
  const callbacks = {
    onApplyLocalDraft: vi.fn(), onRevisionSynced: vi.fn(), onRefreshRevision: vi.fn().mockResolvedValue(1), onPhotoUploaded: vi.fn(),
  }
  const draft = draftFromCheckIn(checkIn)
  const { result } = renderHook(() =>
    useCheckInOffline({ orderId: 'order-1', checkIn, draft, serverRevision: 1, readOnly: false, ...callbacks }),
  )
  await waitFor(() => expect(result.current.uploadRefusal).toBe(status))
  // The queue stops: the second photo is not tried.
  expect(mocks.upload).toHaveBeenCalledTimes(1)

  mocks.upload.mockImplementation(async (_order, { clientUploadId }) => ({ media: { id: clientUploadId }, httpStatus: 201 }))
  act(() => result.current.retryFailedUploads())
  await waitFor(() => expect(result.current.queuedPhotos).toEqual([]))
  expect(result.current.uploadRefusal).toBeNull()
})
