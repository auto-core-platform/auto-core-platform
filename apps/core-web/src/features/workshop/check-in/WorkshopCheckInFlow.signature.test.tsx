import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import { WorkshopCheckInFlow } from './WorkshopCheckInFlow'

const mocks = vi.hoisted(() => ({
  fetch: vi.fn(),
  queuedPhotos: [] as Array<{ clientUploadId: string; status?: string; nextRetryAt?: number | null }>,
}))
vi.mock('@/api/client', () => ({ fetchWithAuth: mocks.fetch }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole('ADMIN') }))
vi.mock('@/api/auth-session', () => ({ useAuthSession: () => ({ data: { activeRole: 'ADMIN' } }) }))
vi.mock('@/api/workshop', () => ({
  workshopKeys: { all: ['workshop'] },
  useWorkshopOrder: () => ({ data: { id: 'order-1', status: 'INTAKE', order_number: 'WO-SYNTH-3905' } }),
  useGenerateWorkshopPdf: () => vi.fn(),
}))
vi.mock('./useCheckInDraftAutosave', () => ({
  useCheckInDraftAutosave: () => ({
    draft: { condition: {}, damage_markers: [], warning_lights: [], odometer: 87000, fuel_level: 50 },
    saveStatus: 'saved',
    flushBeforeNavigate: async () => 1,
  }),
}))
vi.mock('./useCheckInOffline', () => ({
  useCheckInOffline: () => ({ queuedPhotos: mocks.queuedPhotos, localSaveStatus: 'idle' }),
}))
vi.mock('./CheckInVehicleStep', async () => {
  const { WorkshopCheckInInspectionChecklist } = await import('./WorkshopCheckInInspectionChecklist')
  return {
    CheckInVehicleStep: ({ orderId }: { orderId: string }) => <WorkshopCheckInInspectionChecklist orderId={orderId} />,
  }
})
vi.mock('./CheckInConditionStep', () => ({ CheckInConditionStep: () => null }))
vi.mock('@/features/tyre-report/TyreMeasurementSection', () => ({ TyreMeasurementSection: () => null }))
vi.mock('./CheckInChecklistSummary', () => ({ CheckInChecklistSummary: () => null }))

const item = { id: 'item-1', label_snapshot: 'Punkt 1', passed: true, notes: null as string | null, is_required: true }
/** Held until the test lets the checklist save answer. */
let answerPatch = () => {}

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 })

beforeEach(() => {
  mocks.queuedPhotos = []
  mocks.fetch.mockImplementation(async (url: string, init?: RequestInit) => {
    if (url.endsWith('/check-in/media')) return json([])
    if (url.endsWith('/check-in/inspection')) {
      if (init?.method !== 'PATCH') return json({ title: 'Check', items: [item] })
      await new Promise<void>((resolve) => { answerPatch = resolve })
      return json({ title: 'Check', items: [{ ...item, notes: 'Delle' }] })
    }
    return json({ id: 'check-in-1', status: 'DRAFT', revision: 1, inspection_id: 'inspection-1' })
  })
  // jsdom has neither layout nor a canvas.
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
  vi.spyOn(HTMLCanvasElement.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 600, 160))
  HTMLCanvasElement.prototype.setPointerCapture = vi.fn()
  HTMLCanvasElement.prototype.hasPointerCapture = () => false
})
afterEach(() => { cleanup(); vi.restoreAllMocks() })

async function signOnReview() {
  render(<QueryClientProvider client={new QueryClient()}><MemoryRouter>
    <WorkshopCheckInFlow orderId="order-1" />
  </MemoryRouter></QueryClientProvider>)
  await screen.findByLabelText(/Punkt 1.*Notiz|Notiz.*Punkt 1/)
  goTo(/Prüfen/)
  const canvas = await screen.findByTestId('check-in-signature-canvas')
  fireEvent.pointerDown(canvas, { pointerId: 1, clientX: 10, clientY: 10 })
  fireEvent.pointerMove(canvas, { pointerId: 1, clientX: 90, clientY: 60 })
  fireEvent.pointerUp(canvas, { pointerId: 1 })
  expect(screen.queryByTestId('check-in-signature-error')).not.toBeInTheDocument()
}

const goTo = (name: RegExp) => fireEvent.click(screen.getByRole('button', { name }))

async function leaveReview() {
  goTo(/Zustand/)
  await waitFor(() => expect(screen.queryByTestId('check-in-signature-canvas')).not.toBeInTheDocument())
}

async function reopenReview() {
  goTo(/Prüfen/)
  await screen.findByTestId('check-in-signature-canvas')
}

describe('check-in signature and later changes (AUT-3905)', () => {
  it('waits for a running checklist save and then asks for a new signature', async () => {
    await signOnReview()
    goTo(/Fahrzeug/)
    const note = await screen.findByLabelText(/Punkt 1.*Notiz|Notiz.*Punkt 1/)
    fireEvent.change(note, { target: { value: 'Delle' } })
    fireEvent.blur(note)
    goTo(/Prüfen/)
    await new Promise((resolve) => setTimeout(resolve, 30))
    expect(screen.queryByTestId('check-in-signature-canvas')).not.toBeInTheDocument()

    answerPatch()

    expect(await screen.findByTestId('check-in-signature-error')).toBeInTheDocument()
  })

  it('asks for a new signature after a photo was added', async () => {
    await signOnReview()
    await leaveReview()
    mocks.queuedPhotos = [{ clientUploadId: 'photo-1' }]
    await reopenReview()
    expect(screen.getByTestId('check-in-signature-error')).toBeInTheDocument()
  })

  it('asks for a new signature when a photo is missing from the record after its upload gave up', async () => {
    mocks.queuedPhotos = [{ clientUploadId: 'photo-1', status: 'uploading', nextRetryAt: null }]
    await signOnReview()
    await leaveReview()
    mocks.queuedPhotos = [{ clientUploadId: 'photo-1', status: 'failed', nextRetryAt: null }]
    await reopenReview()
    expect(screen.getByTestId('check-in-signature-error')).toBeInTheDocument()
  })

  it('keeps the signature when the active step is tapped again', async () => {
    await signOnReview()
    goTo(/Prüfen/)
    await new Promise((resolve) => setTimeout(resolve, 30))
    expect(screen.queryByTestId('check-in-signature-error')).not.toBeInTheDocument()
  })

  it('keeps the signature when nothing changed', async () => {
    await signOnReview()
    await leaveReview()
    await reopenReview()
    expect(screen.queryByTestId('check-in-signature-error')).not.toBeInTheDocument()
  })
})
