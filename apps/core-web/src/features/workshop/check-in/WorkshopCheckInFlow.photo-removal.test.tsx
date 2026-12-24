import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useState } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import type { CheckInDraftSnapshot } from './check-in-draft'
import { WorkshopCheckInFlow } from './WorkshopCheckInFlow'

const mocks = vi.hoisted(() => ({ persist: vi.fn(), removeQueued: vi.fn(), deleteMedia: vi.fn() }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole('ADMIN') }))
vi.mock('@/api/auth-session', () => ({ useAuthSession: () => ({ data: { activeRole: 'ADMIN' } }) }))
vi.mock('@/api/workshop', () => ({
  useWorkshopOrder: () => ({ data: { id: 'order-1', status: 'INTAKE', order_number: 'WO-SYNTH-3908' } }),
  useGenerateWorkshopPdf: () => vi.fn(),
}))
vi.mock('@/api/tyre-measurements', () => ({
  useTyreMeasurements: () => ({ data: { data: [] }, isLoading: false, isError: false }),
  useCreateTyreMeasurement: () => ({ mutateAsync: vi.fn() }),
}))
vi.mock('@/api/workshop-check-in', () => {
  const record = {
    id: 'check-in-1',
    status: 'DRAFT',
    revision: 1,
    condition_json: {},
    damage_markers_json: [{ id: 'marker-1', zone_id: 'ROOF', type: 'DENT', note: '', media_ids: ['photo-a'] }],
    odometer: 1000,
    fuel_level: 50,
  }
  // Without network a refetch is paused: its promise stays open.
  const paused = () => new Promise<never>(() => undefined)
  return {
    workshopCheckInKeys: {
      record: (orderId: string) => ['workshop-check-in', orderId],
      inspection: (orderId: string) => ['inspection', orderId],
      media: (orderId: string) => ['media', orderId],
    },
    fetchWorkshopCheckInRecord: paused,
    useWorkshopCheckIn: () => ({ data: record, refetch: paused }),
    useWorkshopCheckInMedia: () => ({ data: [], refetch: paused }),
    useWorkshopCheckInInspection: () => ({ data: undefined }),
    useCreateWorkshopCheckIn: () => ({ mutateAsync: vi.fn() }),
    useCompleteWorkshopCheckIn: () => ({ mutateAsync: vi.fn(), isPending: false }),
    useUploadWorkshopCheckInMedia: () => ({ mutateAsync: vi.fn() }),
    useUpdateWorkshopCheckInDraft: () => ({ mutateAsync: vi.fn() }),
    useUpdateWorkshopCheckInInspection: () => ({ mutateAsync: vi.fn(), isPending: false }),
    deleteWorkshopCheckInMedia: mocks.deleteMedia,
  }
})
vi.mock('./useCheckInOffline', () => ({
  useCheckInOffline: () => {
    const [queuedPhotos, setQueuedPhotos] = useState([{ clientUploadId: 'photo-a', status: 'queued', mimeType: 'image/jpeg', sizeBytes: 1 }])
    return {
      queuedPhotos,
      persistDraftLocally: mocks.persist,
      pendingPhotoIds: async () => queuedPhotos.map((photo) => photo.clientUploadId),
      removeQueuedPhoto: async (id: string) => {
        mocks.removeQueued(id)
        setQueuedPhotos([])
      },
    }
  },
}))
vi.mock('./CheckInVehicleStep', () => ({ CheckInVehicleStep: () => null }))
vi.mock('./CheckInSaveIndicator', () => ({ CheckInSaveIndicator: () => null }))

afterEach(() => { cleanup(); vi.clearAllMocks(); vi.restoreAllMocks() })

const storedPhotoIds = () =>
  (mocks.persist.mock.lastCall?.[0] as CheckInDraftSnapshot | undefined)?.damage_markers.flatMap((marker) => marker.media_ids)

describe('AUT-3908: removing a queued photo without network', () => {
  it('cleans the damage in the stored draft although no refetch ever resolves', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    render(<QueryClientProvider client={new QueryClient()}><MemoryRouter>
      <WorkshopCheckInFlow orderId="order-1" />
    </MemoryRouter></QueryClientProvider>)

    fireEvent.click(await screen.findByTestId('check-in-next'))
    fireEvent.click(await screen.findByRole('button', { name: 'Foto 1 entfernen' }))

    await waitFor(() => expect(storedPhotoIds()).toEqual([]))
    expect(mocks.removeQueued).toHaveBeenCalledWith('photo-a')
    expect(mocks.deleteMedia).not.toHaveBeenCalled()
  })
})
