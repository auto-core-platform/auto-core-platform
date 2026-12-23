import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, waitFor } from '@testing-library/react'
import { StrictMode } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import { WorkshopCheckInFlow } from './WorkshopCheckInFlow'

const mocks = vi.hoisted(() => ({ create: vi.fn(), refetch: vi.fn(), toastError: vi.fn(), pendingIds: [] as string[] }))
vi.mock('sonner', () => ({ toast: { error: mocks.toastError, success: vi.fn() } }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole('ADMIN') }))
vi.mock('@/api/auth-session', () => ({
  useAuthSession: () => ({ data: { userId: 'user-1', activeRole: 'ADMIN', activeSiteId: 'site-1', activeTenant: { id: 'tenant-1' } } }),
}))
vi.mock('@/api/workshop', () => ({
  useWorkshopOrder: () => ({ data: { id: 'order-1', status: 'INTAKE', order_number: 'WO-SYNTH-2496' } }),
  useGenerateWorkshopPdf: () => vi.fn(),
}))
vi.mock('@/api/tyre-measurements', () => ({
  useTyreMeasurements: () => ({ data: { data: [] }, isLoading: false, isError: false }),
  useCreateTyreMeasurement: () => ({ mutateAsync: vi.fn() }),
}))
vi.mock('@/api/workshop-check-in', () => ({
  useWorkshopCheckIn: () => ({ data: null, isLoading: false, isError: false, refetch: mocks.refetch }),
  useWorkshopCheckInMedia: () => ({ data: [], refetch: vi.fn() }),
  useWorkshopCheckInInspection: () => ({ data: undefined }),
  useCreateWorkshopCheckIn: () => ({ mutateAsync: mocks.create }),
  useCompleteWorkshopCheckIn: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useUploadWorkshopCheckInMedia: () => ({ mutateAsync: vi.fn() }),
  useUpdateWorkshopCheckInInspection: () => ({ mutateAsync: vi.fn(), isPending: false }),
}))
vi.mock('./check-in-offline-store', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./check-in-offline-store')>()),
  // Slow IndexedDB read: the id is only known after this await, as in the browser.
  loadPendingCheckInCreate: vi.fn(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); return null }),
  savePendingCheckInCreate: vi.fn(async () => undefined),
  clearPendingCheckInCreate: vi.fn(async () => undefined),
}))
vi.mock('./useCheckInDraftAutosave', () => ({
  useCheckInDraftAutosave: () => ({ draft: null, saveStatus: 'saved', flushBeforeNavigate: async () => 1 }),
}))
vi.mock('./useCheckInOffline', () => ({
  useCheckInOffline: () => ({ queuedPhotos: [], status: 'online', hasUnsyncedChanges: false }),
}))

afterEach(() => { cleanup(); vi.clearAllMocks() })

function show() {
  render(<StrictMode><QueryClientProvider client={new QueryClient()}><MemoryRouter>
    <WorkshopCheckInFlow orderId="order-1" />
  </MemoryRouter></QueryClientProvider></StrictMode>)
}

describe('check-in create on open (AUT-2496)', () => {
  it('creates the check-in exactly once when the effect runs twice', async () => {
    mocks.create.mockResolvedValue({ id: 'check-in-1' })
    show()
    await waitFor(() => expect(mocks.create).toHaveBeenCalled())
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(mocks.create).toHaveBeenCalledTimes(1)
    expect(mocks.toastError).not.toHaveBeenCalled()
  })

  it('does not toast CHECK_IN_EXISTS when the record is loadable', async () => {
    mocks.create.mockRejectedValue(Object.assign(new Error('exists'), { code: 'CHECK_IN_EXISTS' }))
    mocks.refetch.mockResolvedValue({ data: { id: 'check-in-1', status: 'DRAFT', revision: 1 } })
    show()
    await waitFor(() => expect(mocks.refetch).toHaveBeenCalled())
    expect(mocks.toastError).not.toHaveBeenCalled()
  })

  it('toasts when creating fails and nothing can be loaded', async () => {
    mocks.create.mockRejectedValue(new Error('boom'))
    mocks.refetch.mockResolvedValue({ data: null })
    show()
    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledTimes(1))
  })
})
