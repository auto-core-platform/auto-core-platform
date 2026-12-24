import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { toast } from 'sonner'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import deWorkshop from '../../../../../../locales/de/workshop.json'
import { WorkshopCheckInFlow } from './WorkshopCheckInFlow'

const mocks = vi.hoisted(() => ({ fetch: vi.fn() }))
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }))
vi.mock('@/api/client', () => ({ fetchWithAuth: mocks.fetch }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole('ADMIN') }))
vi.mock('@/api/auth-session', () => ({ useAuthSession: () => ({ data: { activeRole: 'ADMIN' } }) }))
vi.mock('@/api/workshop', () => ({
  workshopKeys: { all: ['workshop'] },
  useWorkshopOrder: () => ({ data: { id: 'order-1', status: 'INTAKE', order_number: 'WO-SYNTH-2' } }),
  useGenerateWorkshopPdf: () => vi.fn(),
}))
vi.mock('./useCheckInOffline', () => ({
  useCheckInOffline: () => ({
    queuedPhotos: [], localSaveStatus: 'idle', persistDraftLocally: async () => undefined,
    markDraftSynced: async () => undefined, pendingPhotoIds: async () => [],
  }),
}))
vi.mock('./CheckInOdometerField', () => ({ CheckInOdometerField: () => null }))
vi.mock('./CheckInConditionStep', () => ({ CheckInConditionStep: () => null }))
vi.mock('./CheckInChecklistSummary', () => ({ CheckInChecklistSummary: () => null }))
vi.mock('@/features/tyre-report/TyreMeasurementSection', () => ({ TyreMeasurementSection: () => null }))

const text = deWorkshop.checkIn
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status })
const conflict = () => json(409, { code: 'CHECK_IN_CONFLICT' })

/** Like the API: every write needs the current revision; the record names the stored signature. */
function createServer() {
  const server = {
    record: {
      id: 'check-in-1', workshop_order_id: 'order-1', status: 'DRAFT', revision: 1, odometer: 88000, fuel_level: 60,
      condition_json: { schema_version: 1, tyre_season: 'UNKNOWN', exterior_notes: '', interior_notes: '' },
      damage_markers_json: [], items_left: '', key_count: 0, warning_lights: [], signature_media_id: null as string | null,
    } as Record<string, unknown> & { revision: number },
    savesFail: false,
    signatures: 0,
    completions: [] as unknown[],
    /** Runs once, before the completion is checked. */
    beforeComplete: () => {},
    change: (fields: Record<string, unknown>) => {
      server.record = { ...server.record, ...fields, revision: server.record.revision + 1 }
    },
  }
  mocks.fetch.mockImplementation(async (url: string, init?: RequestInit) => {
    const stale = (revision: unknown) => Number(revision) !== server.record.revision
    if (url.endsWith('/check-in/media')) {
      if (init?.method !== 'POST') return json(200, { data: [] })
      if (stale((init.body as FormData).get('expected_revision'))) return conflict()
      server.signatures += 1
      const id = `signature-${server.signatures}`
      server.change({ signature_media_id: id })
      return json(201, { id, purpose: 'CHECK_IN_SIGNATURE' })
    }
    if (url.endsWith('/check-in/complete')) {
      server.beforeComplete()
      server.beforeComplete = () => {}
      const body = JSON.parse(String(init?.body))
      if (stale(body.expected_revision)) return conflict()
      server.completions.push(body.signature_media_id)
      server.change({ status: 'COMPLETED' })
      return json(200, server.record)
    }
    if (init?.method !== 'PATCH') return json(200, server.record)
    if (server.savesFail) return json(500, {})
    const { expected_revision, condition, damage_markers, ...fields } = JSON.parse(String(init.body))
    if (stale(expected_revision)) return conflict()
    server.change({ ...fields, condition_json: { schema_version: 1, ...condition }, damage_markers_json: damage_markers })
    return json(200, server.record)
  })
  return server
}

let server: ReturnType<typeof createServer>

beforeEach(async () => {
  // jsdom has neither layout nor a canvas.
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
  vi.spyOn(HTMLCanvasElement.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 600, 160))
  HTMLCanvasElement.prototype.toBlob = (done) => done(new Blob(['ink'], { type: 'image/png' }))
  HTMLCanvasElement.prototype.setPointerCapture = vi.fn()
  HTMLCanvasElement.prototype.hasPointerCapture = () => false
  server = createServer()
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(<QueryClientProvider client={client}><MemoryRouter><WorkshopCheckInFlow orderId="order-1" /></MemoryRouter></QueryClientProvider>)
  await waitFor(() => expect(document.getElementById('check-in-fuel')).toHaveValue(60))
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.clearAllMocks()
})

async function sign() {
  const canvas = await screen.findByTestId('check-in-signature-canvas')
  fireEvent.pointerDown(canvas, { pointerId: 1, clientX: 10, clientY: 10 })
  fireEvent.pointerMove(canvas, { pointerId: 1, clientX: 90, clientY: 60 })
  fireEvent.pointerUp(canvas, { pointerId: 1 })
}
async function signOnReview() {
  fireEvent.click(screen.getByRole('button', { name: /Prüfen/ }))
  await sign()
  fireEvent.click(screen.getByRole('checkbox', { name: text.review.signatureAcknowledgementAria }))
  fireEvent.change(screen.getByTestId('check-in-signed-by-name'), { target: { value: 'Alex Muster' } })
}
const complete = async () => {
  const button = screen.getByRole('button', { name: text.complete.action })
  await waitFor(() => expect(button).toBeEnabled())
  fireEvent.click(button)
}
/** The page says why, and no old signature is left that could complete the changed check-in. */
const askedToSignAgain = async () => {
  await waitFor(() => expect(toast.error).toHaveBeenCalledWith(text.complete.changed))
  expect(toast.error).toHaveBeenCalledTimes(1)
  await screen.findByTestId('check-in-signature-error')
  // Longer than the page needs to take in a reloaded record.
  await new Promise((resolve) => setTimeout(resolve, 50))
  expect(screen.getByTestId('check-in-signature-error')).toBeInTheDocument()
  expect(server.completions).toEqual([])
}

it('takes over what a colleague saved while the customer signed, and completes after a new signature', async () => {
  await signOnReview()
  server.change({ items_left: 'Kindersitz' })
  await complete()
  await askedToSignAgain()

  await sign()
  await complete()
  await waitFor(() => expect(toast.success).toHaveBeenCalledWith(text.complete.success))
  expect(server.record).toMatchObject({ status: 'COMPLETED', items_left: 'Kindersitz' })
})

it('does not reuse the uploaded signature when the change comes right before completing', async () => {
  await signOnReview()
  server.beforeComplete = () => server.change({ items_left: 'Kindersitz' })
  await complete()
  await askedToSignAgain()

  await sign()
  await complete()
  await waitFor(() => expect(server.completions).toEqual(['signature-2']))
})

it('says the same when saving the last input brought in the change', async () => {
  server.savesFail = true
  fireEvent.change(document.getElementById('check-in-fuel') as HTMLElement, { target: { value: '40' } })
  await signOnReview()
  server.savesFail = false
  server.change({ items_left: 'Kindersitz' })
  vi.mocked(toast.error).mockClear()
  await complete()
  await askedToSignAgain()

  expect(server.record).toMatchObject({ fuel_level: 40, items_left: 'Kindersitz' })
})

it('names a check-in that a colleague completed meanwhile', async () => {
  await signOnReview()
  server.change({ status: 'COMPLETED' })
  await complete()

  await waitFor(() => expect(toast.error).toHaveBeenCalledWith(text.errors.CHECK_IN_COMPLETED))
  expect(toast.error).not.toHaveBeenCalledWith(text.complete.changed)
})
