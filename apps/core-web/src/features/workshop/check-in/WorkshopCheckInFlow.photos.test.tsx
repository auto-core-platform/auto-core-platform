import type { CheckInPhotoCapture } from './useCheckInPhotoCapture'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import deWorkshop from '../../../../../../locales/de/workshop.json'
import { accessForRole } from '@/access/test-access'
import type { WorkshopCheckInMedia } from '@/api/workshop-check-in'
import type { CheckInSignaturePadHandle } from './CheckInSignaturePad'
import { WorkshopCheckInFlow } from './WorkshopCheckInFlow'

const mocks = vi.hoisted(() => {
  const record = {
    id: 'check-in-1', status: 'DRAFT', revision: 1, signature_media_id: 'signature-1', signed_by_name: 'pilot customer',
    condition_json: {}, damage_markers_json: [], items_left: '', key_count: 1, warning_lights: [], odometer: 87000, fuel_level: 50,
  }
  return {
    record,
    update: vi.fn(),
    complete: vi.fn(),
    upload: vi.fn(),
    order: { data: { id: 'order-1', status: 'INTAKE', order_number: 'WO-SYNTH-3918' } },
    query: { data: record, refetch: vi.fn(async () => ({ data: record })) },
    media: { data: [], refetch: vi.fn() },
    stored: { draft: null as null | Record<string, unknown> },
    queue: { photos: [] as Array<{ clientUploadId: string; status: string; nextRetryAt: null }> },
    uploads: { refusal: null as null | 401 | 403, retry: vi.fn() },
    offline: { completedRemotely: undefined as undefined | (() => void) },
  }
})
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole('ADMIN') }))
vi.mock('@/api/auth-session', () => ({ useAuthSession: () => ({ data: { activeRole: 'ADMIN' } }) }))
vi.mock('@/api/workshop', () => ({ useWorkshopOrder: () => mocks.order, useGenerateWorkshopPdf: () => vi.fn() }))
vi.mock('@/api/workshop-check-in', () => ({
  useWorkshopCheckIn: () => mocks.query,
  useWorkshopCheckInMedia: () => mocks.media,
  useWorkshopCheckInInspection: () => ({ data: undefined }),
  useCreateWorkshopCheckIn: () => ({ mutateAsync: vi.fn() }),
  useUpdateWorkshopCheckInDraft: () => ({ mutateAsync: mocks.update }),
  useCompleteWorkshopCheckIn: () => ({ mutateAsync: mocks.complete, isPending: false }),
  useUploadWorkshopCheckInMedia: () => ({ mutateAsync: mocks.upload }),
  useUpdateWorkshopCheckInInspection: () => ({ mutateAsync: vi.fn() }),
  workshopCheckInKeys: { record: (orderId: string) => ['workshop-check-in', orderId], inspection: (orderId: string) => ['inspection', orderId], media: (orderId: string) => ['media', orderId] },
  fetchWorkshopCheckInRecord: async () => mocks.record,
}))
vi.mock('./useCheckInOffline', async () => {
  const { useEffect } = await import('react')
  return {
  useCheckInOffline: ({ onApplyLocalDraft, onCompletedRemotely }: {
    onApplyLocalDraft: (draft: unknown, revision: number) => void
    onCompletedRemotely: () => void
  }) => {
    mocks.offline.completedRemotely = onCompletedRemotely
    // As after a reload: the dirty draft from IndexedDB is applied once.
    useEffect(() => {
      const draft = mocks.stored.draft
      mocks.stored.draft = null
      if (draft) onApplyLocalDraft(draft, 1)
    })
    return {
    queuedPhotos: mocks.queue.photos,
    uploadRefusal: mocks.uploads.refusal,
    retryFailedUploads: mocks.uploads.retry,
    persistDraftLocally: async () => undefined,
    markDraftSynced: async () => undefined,
    discardLocalDraft: async (options?: { withPhotos: boolean }) => { if (options?.withPhotos) mocks.queue.photos = [] },
    pendingPhotoIds: async () => mocks.queue.photos.map((photo) => photo.clientUploadId),
    enqueuePhoto: async () => undefined,
    }
  },
  }
})
vi.mock('./CheckInVehicleStep', () => ({ CheckInVehicleStep: () => null }))
vi.mock('@/lib/id', () => ({ generateId: () => 'lost' }))
vi.mock('./CheckInConditionStep', () => ({
  CheckInConditionStep: ({ onPatch, capture }: {
    onPatch: (patch: object) => void
    capture: CheckInPhotoCapture
  }) => (
    <>
      <button type="button" data-testid="mock-mark" onClick={() => onPatch({ damage_markers: [{ id: 'm', zone_id: 'ROOF', type: 'DENT', note: '', media_ids: ['lost'] }] })}>mark</button>
      <button type="button" data-testid="mock-capture" onClick={() => void capture.addPhotos([new File(['x'], 'lost.png', { type: 'image/png' })], [])}>capture</button>
    </>
  ),
}))
vi.mock('@/features/tyre-report/TyreMeasurementSection', () => ({ TyreMeasurementSection: () => null }))
vi.mock('./CheckInReviewStep', () => ({
  CheckInReviewStep: ({ onAcknowledgedChange, onInkChange, signaturePadRef, media }: {
    onAcknowledgedChange: (value: boolean) => void
    onInkChange: (hasInk: boolean) => void
    signaturePadRef: { current: CheckInSignaturePadHandle | null }
    media: WorkshopCheckInMedia[]
  }) => (
    <div data-testid="check-in-step-review">
      <output data-testid="mock-media">{media.map((item) => item.id).join(',')}</output>
      <button type="button" data-testid="mock-acknowledge" onClick={() => onAcknowledgedChange(true)}>ack</button>
      <button type="button" data-testid="mock-sign" onClick={() => {
        signaturePadRef.current = { hasInk: () => true, clear: vi.fn(), toPngBlob: async () => new Blob(['ink']) }
        onInkChange(true)
      }}>sign</button>
    </div>
  ),
}))
vi.mock('./CheckInSaveIndicator', () => ({ CheckInSaveIndicator: () => null }))
vi.mock('./CheckInConflictDialog', () => ({
  CheckInConflictDialog: ({ open, onDiscardLocal }: { open: boolean; onDiscardLocal: () => void }) =>
    open ? <button type="button" data-testid="mock-discard" onClick={onDiscardLocal}>discard</button> : null,
}))

beforeEach(() => {
  mocks.queue.photos = [{ clientUploadId: 'lost', status: 'failed', nextRetryAt: null }]
  mocks.stored.draft = null
  mocks.uploads.refusal = null
  // Like the API: the answer is the whole record on the next revision.
  mocks.update.mockImplementation(async ({ body }) => {
    const { expected_revision, condition, damage_markers, ...fields } = body
    return { ...mocks.record, ...fields, condition_json: condition, damage_markers_json: damage_markers, revision: expected_revision + 1 }
  })
  mocks.complete.mockResolvedValue({})
  mocks.upload.mockResolvedValue({ id: 'signature-2' })
})
afterEach(() => { cleanup(); vi.clearAllMocks() })

async function openCondition() {
  render(<QueryClientProvider client={new QueryClient()}><MemoryRouter>
    <WorkshopCheckInFlow orderId="order-1" />
  </MemoryRouter></QueryClientProvider>)
  fireEvent.click(screen.getByTestId('check-in-next'))
  await screen.findByTestId('mock-mark')
}

async function openReview() {
  fireEvent.click(screen.getByTestId('check-in-next'))
  await screen.findByTestId('check-in-step-review')
  fireEvent.click(screen.getByTestId('mock-acknowledge'))
  // The signature the draft names was given for an unknown version of it.
  expect(screen.getByTestId('check-in-complete')).toBeDisabled()
  fireEvent.click(screen.getByTestId('mock-sign'))
}

describe('check-in completion with photos (AUT-3918)', () => {
  it('saves a marker whose photo upload gave up, without the photo, before completing', async () => {
    await openCondition()
    fireEvent.click(screen.getByTestId('mock-mark'))
    await openReview()
    fireEvent.click(screen.getByTestId('check-in-complete'))
    await waitFor(() => expect(mocks.complete).toHaveBeenCalledTimes(1))
    expect(mocks.complete.mock.calls[0][0].signatureMediaId).toBe('signature-2')
    const lastSave = mocks.update.mock.calls.at(-1)?.[0]
    expect(lastSave.body.damage_markers).toEqual([{ id: 'm', zone_id: 'ROOF', type: 'DENT', note: '', media_ids: [] }])
    expect(mocks.update.mock.invocationCallOrder.at(-1)).toBeLessThan(mocks.complete.mock.invocationCallOrder[0])
  })

  it.each([
    [401, deWorkshop.checkIn.complete.uploadsRefused401],
    [403, deWorkshop.checkIn.complete.uploadsRefused403],
  ] as const)('names the cause and offers the retry when the uploads stopped with %s', async (refusal, message) => {
    mocks.uploads.refusal = refusal
    mocks.queue.photos.push({ clientUploadId: 'next', status: 'queued', nextRetryAt: null })
    await openCondition()
    await openReview()
    expect(screen.getByTestId('check-in-upload-refusal')).toHaveTextContent(message)
    expect(screen.getByTestId('check-in-complete')).toBeDisabled()
    expect(toast.error).not.toHaveBeenCalled()

    fireEvent.click(screen.getByTestId('check-in-footer-retry-uploads'))
    expect(mocks.uploads.retry).toHaveBeenCalledTimes(1)
  })

  it('names the cause also when the only photo gave up, without blocking', async () => {
    mocks.uploads.refusal = 401
    await openCondition()
    await openReview()
    expect(screen.getByTestId('check-in-upload-refusal')).toHaveTextContent(deWorkshop.checkIn.complete.uploadsRefused401)
    expect(screen.getByTestId('check-in-complete')).toBeEnabled()
  })

  it('names the cause before anybody signs, next to what is still missing', async () => {
    mocks.uploads.refusal = 403
    await openCondition()
    fireEvent.click(screen.getByTestId('check-in-next'))
    await screen.findByTestId('check-in-step-review')

    expect(screen.getByTestId('check-in-upload-refusal')).toHaveTextContent(deWorkshop.checkIn.complete.uploadsRefused403)
    expect(screen.getByTestId('check-in-footer-retry-uploads')).toBeEnabled()
    expect(screen.getByTestId('check-in-footer-reason')).toHaveTextContent(deWorkshop.checkIn.complete.fields.signature)
    expect(screen.getByTestId('check-in-complete')).toHaveAccessibleDescription(
      expect.stringContaining(deWorkshop.checkIn.complete.uploadsRefused403),
    )
  })

  it('does not complete when the final draft save fails', async () => {
    mocks.update.mockRejectedValue(new Error('rejected'))
    await openCondition()
    fireEvent.click(screen.getByTestId('mock-mark'))
    await openReview()
    const savesBefore = mocks.update.mock.calls.length
    fireEvent.click(screen.getByTestId('check-in-complete'))
    await waitFor(() => expect(mocks.update.mock.calls.length).toBeGreaterThan(savesBefore))
    await waitFor(() => expect(toast.error).toHaveBeenCalled())
    expect(mocks.complete).not.toHaveBeenCalled()
  })

  const restored = {
    odometer: 87000, fuel_level: 50, items_left: '', key_count: 1, warning_lights: [], condition: {},
    damage_markers: [{ id: 'm', zone_id: 'ROOF', type: 'DENT', note: '', media_ids: [] }],
  }

  it('sends a restored unsaved draft before completing, without any further edit', async () => {
    mocks.stored.draft = restored
    await openCondition()
    await openReview()
    fireEvent.click(screen.getByTestId('check-in-complete'))
    await waitFor(() => expect(mocks.complete).toHaveBeenCalledTimes(1))
    expect(mocks.update.mock.calls.at(-1)?.[0].body.damage_markers).toEqual(restored.damage_markers)
    expect(mocks.update.mock.invocationCallOrder.at(-1)).toBeLessThan(mocks.complete.mock.invocationCallOrder[0])
  })

  it('does not complete a restored draft the server rejects', async () => {
    mocks.stored.draft = restored
    mocks.update.mockRejectedValue(new Error('rejected'))
    await openCondition()
    await openReview()
    fireEvent.click(screen.getByTestId('check-in-complete'))
    await waitFor(() => expect(mocks.update).toHaveBeenCalled())
    await waitFor(() => expect(toast.error).toHaveBeenCalled())
    expect(mocks.complete).not.toHaveBeenCalled()
  })

  it('forgets a never-uploaded photo once it is discarded because the check-in was completed elsewhere', async () => {
    await openCondition()
    fireEvent.click(screen.getByTestId('mock-capture'))
    fireEvent.click(screen.getByTestId('check-in-next'))
    await screen.findByTestId('check-in-step-review')
    expect(screen.getByTestId('mock-media')).toHaveTextContent('lost')
    act(() => mocks.offline.completedRemotely?.())
    fireEvent.click(await screen.findByTestId('mock-discard'))
    await waitFor(() => expect(screen.getByTestId('mock-media')).toBeEmptyDOMElement())
  })
})
