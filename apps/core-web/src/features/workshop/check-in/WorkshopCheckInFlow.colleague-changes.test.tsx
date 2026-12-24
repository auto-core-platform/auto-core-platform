import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import { workshopCheckInKeys } from '@/api/workshop-check-in'
import deWorkshop from '../../../../../../locales/de/workshop.json'
import { WorkshopCheckInFlow } from './WorkshopCheckInFlow'

const mocks = vi.hoisted(() => ({ fetch: vi.fn() }))
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }))
vi.mock('@/api/client', () => ({ fetchWithAuth: mocks.fetch }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole('ADMIN') }))
vi.mock('@/api/auth-session', () => ({ useAuthSession: () => ({ data: { activeRole: 'ADMIN' } }) }))
vi.mock('@/api/workshop', () => ({
  workshopKeys: { all: ['workshop'] },
  useWorkshopOrder: () => ({ data: { id: 'order-1', status: 'INTAKE', order_number: 'WO-SYNTH-3' } }),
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
vi.mock('@/features/tyre-report/TyreMeasurementSection', () => ({ TyreMeasurementSection: () => null }))

const text = deWorkshop.checkIn
const okCount = (ok: number) => text.inspection.summary.okCount.replace('{{ok}}', String(ok)).replace('{{total}}', '2')
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status })
const item = (id: string, label: string) => ({
  id, label_snapshot: label, is_required: false, response_type: 'PASS_FAIL', passed: null as boolean | null, notes: null as string | null,
})

/** Like the API: every write needs the current revision and moves it one up. */
function createServer() {
  const server = {
    record: {
      id: 'check-in-1', workshop_order_id: 'order-1', status: 'DRAFT', revision: 1, odometer: 88000, fuel_level: 60,
      condition_json: { schema_version: 1, tyre_season: 'UNKNOWN', exterior_notes: '', interior_notes: '' },
      damage_markers_json: [], items_left: '', key_count: 0, warning_lights: [], signature_media_id: null,
      inspection_id: 'inspection-1', status_note: null,
    } as Record<string, unknown> & { revision: number },
    items: [item('lights', 'Licht'), item('horn', 'Hupe')],
    media: [] as Array<{ id: string; purpose: string; mime_type: string; size_bytes: number; preview_url: string }>,
    reads: { inspection: 0, media: 0 },
    failing: [] as Array<'inspection' | 'media'>,
    /** Runs once, right after the record was read. */
    afterRecordRead: () => {},
    completions: 0,
    /** Holds the answer of the next checklist read, which the server has already put together. */
    holdRead: null as Promise<void> | null,
    bump: (fields: Record<string, unknown> = {}) => {
      server.record = { ...server.record, ...fields, revision: server.record.revision + 1 }
    },
    answer: (id: string, values: { passed?: boolean; notes?: string }) => {
      server.items = server.items.map((entry) => (entry.id === id ? { ...entry, ...values } : entry))
    },
  }
  const inspection = () => ({ id: 'inspection-1', items: server.items })
  mocks.fetch.mockImplementation(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET'
    if (method === 'GET') {
      const part = url.endsWith('/inspection') ? 'inspection' : url.endsWith('/media') ? 'media' : null
      if (!part) {
        server.afterRecordRead()
        server.afterRecordRead = () => {}
        return json(200, server.record)
      }
      server.reads[part] += 1
      if (server.failing.includes(part)) return json(500, {})
      const response = json(200, part === 'media' ? { data: server.media } : inspection())
      const { holdRead } = server
      if (part === 'inspection') server.holdRead = null
      if (part === 'inspection' && holdRead) await holdRead
      return response
    }
    const form = init?.body instanceof FormData ? init.body : null
    const body = form ? null : JSON.parse(String(init?.body))
    if (Number(form ? form.get('expected_revision') : body.expected_revision) !== server.record.revision) {
      return json(409, { code: 'CHECK_IN_CONFLICT' })
    }
    if (form) {
      server.bump({ signature_media_id: 'signature' })
      return json(201, { id: 'signature', purpose: 'CHECK_IN_SIGNATURE' })
    }
    if (url.endsWith('/complete')) {
      server.completions += 1
      server.bump({ status: 'COMPLETED' })
      return json(200, server.record)
    }
    if (url.endsWith('/inspection')) {
      for (const { id, ...values } of body.items) server.answer(id, values)
      server.bump()
      return json(200, inspection())
    }
    const { condition, damage_markers, ...fields } = body
    server.bump({ ...fields, condition_json: { schema_version: 1, ...condition }, damage_markers_json: damage_markers })
    return json(200, server.record)
  })
  return server
}

let server: ReturnType<typeof createServer>
let client: QueryClient

const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 40)))
const show = async () => {
  render(<QueryClientProvider client={client}><MemoryRouter><WorkshopCheckInFlow orderId="order-1" /></MemoryRouter></QueryClientProvider>)
  await screen.findByRole('button', { name: 'OK: Licht' })
  await settle()
}
/** The page hears of the newest revision, as after a save or when the record is loaded again. */
const loadRecord = async () => {
  await act(() => client.invalidateQueries({ queryKey: workshopCheckInKeys.record('order-1') }))
  await settle()
}
const pass = (label: string) => screen.getByRole('button', { name: `OK: ${label}` })

beforeEach(async () => {
  // jsdom has neither layout nor a canvas.
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
  vi.spyOn(HTMLCanvasElement.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 600, 160))
  HTMLCanvasElement.prototype.toBlob = (done) => done(new Blob(['ink'], { type: 'image/png' }))
  HTMLCanvasElement.prototype.setPointerCapture = vi.fn()
  HTMLCanvasElement.prototype.hasPointerCapture = () => false
  server = createServer()
  client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 300_000 } } })
  await show()
})
afterEach(() => {
  cleanup()
  onlineManager.setOnline(true)
  vi.restoreAllMocks()
  vi.clearAllMocks()
})

async function signOnReview() {
  fireEvent.click(screen.getByRole('button', { name: /Prüfen/ }))
  const canvas = await screen.findByTestId('check-in-signature-canvas')
  fireEvent.pointerDown(canvas, { pointerId: 1, clientX: 10, clientY: 10 })
  fireEvent.pointerMove(canvas, { pointerId: 1, clientX: 90, clientY: 60 })
  fireEvent.pointerUp(canvas, { pointerId: 1 })
  fireEvent.click(screen.getByRole('checkbox', { name: text.review.signatureAcknowledgementAria }))
  fireEvent.change(screen.getByTestId('check-in-signed-by-name'), { target: { value: 'Alex Muster' } })
  await waitFor(() => expect(screen.getByTestId('check-in-complete')).toBeEnabled())
}

it('shows a checklist answer of a colleague and drops the signature', async () => {
  await signOnReview()
  server.answer('lights', { passed: false, notes: 'Links defekt' })
  server.bump()
  await loadRecord()

  expect(await screen.findByText(/Links defekt/)).toBeInTheDocument()
  expect(screen.getByTestId('check-in-signature-error')).toBeInTheDocument()
  expect(screen.getByTestId('check-in-complete')).toBeDisabled()
})

it('shows a photo of a colleague and drops the signature', async () => {
  await signOnReview()
  expect(document.querySelector('img[src^="data:image/png"]')).toBeNull()
  server.media = [{ id: 'photo-1', purpose: 'CHECK_IN', mime_type: 'image/jpeg', size_bytes: 1, preview_url: 'data:image/png;base64,AA==' }]
  server.bump()
  await loadRecord()

  expect(document.querySelector('img[src^="data:image/png"]')).toBeInTheDocument()
  expect(screen.getByTestId('check-in-signature-error')).toBeInTheDocument()
})

it('does not load again after own saves of the draft, the checklist and the signature', async () => {
  const before = { ...server.reads }
  fireEvent.click(pass('Licht'))
  await waitFor(() => expect(server.record.revision).toBe(2))
  await settle()
  fireEvent.change(document.getElementById('check-in-fuel') as HTMLElement, { target: { value: '40' } })
  await waitFor(() => expect(server.record.revision).toBe(3), { timeout: 3000 })
  await loadRecord()
  expect(server.reads).toEqual(before)

  await signOnReview()
  fireEvent.click(screen.getByTestId('check-in-complete'))
  await waitFor(() => expect(server.completions).toBe(1))
  await settle()
  expect(server.reads.inspection).toBe(before.inspection)
})

it.each([
  ['arrives', false],
  ['fails', true],
])('keeps a typed note that is not saved yet when the reload %s', async (_case, fails) => {
  const note = () => screen.getByRole('textbox', { name: /Hupe/ })
  fireEvent.change(note(), { target: { value: 'klingt leise' } })
  const before = server.reads.inspection
  server.answer('lights', { passed: true })
  server.bump()
  if (fails) server.failing = ['inspection', 'media']
  await loadRecord()
  expect(server.reads.inspection).toBe(before + 1)
  expect(note()).toHaveValue('klingt leise')

  server.failing = []
  fireEvent.blur(note())
  await waitFor(() => expect(server.items).toMatchObject([{ passed: true }, { notes: 'klingt leise' }]))
})

it('keeps an own answer that is saved while the reload is on its way', async () => {
  let release = () => {}
  server.holdRead = new Promise<void>((resolve) => { release = resolve })
  server.answer('lights', { passed: true })
  server.bump()
  await loadRecord()
  fireEvent.click(pass('Hupe'))
  await waitFor(() => expect(server.items[1].passed).toBe(true))
  release()
  await settle()

  fireEvent.click(screen.getByRole('button', { name: /Prüfen/ }))
  expect(await screen.findByTestId('check-in-checklist-summary-count')).toHaveTextContent(okCount(2))
})

it('does not complete with changes that could not be loaded before the customer signed', async () => {
  server.answer('lights', { passed: false, notes: 'Links defekt' })
  server.bump()
  server.failing = ['inspection']
  await loadRecord()
  await signOnReview()
  server.failing = []
  fireEvent.click(screen.getByTestId('check-in-complete'))

  await waitFor(() => expect(toast.error).toHaveBeenCalledWith(text.complete.changed))
  expect(await screen.findByText(/Links defekt/)).toBeInTheDocument()
  expect(server.completions).toBe(0)
})

it('loads the checklist again when the page is opened with an old one in the cache', async () => {
  cleanup()
  server.answer('lights', { passed: true })
  server.bump()
  await client.fetchQuery({ queryKey: workshopCheckInKeys.record('order-1'), queryFn: async () => server.record, staleTime: 0 })
  await show()

  fireEvent.click(screen.getByRole('button', { name: /Prüfen/ }))
  expect(await screen.findByTestId('check-in-checklist-summary-count')).toHaveTextContent(okCount(1))
})

it('asks for no second signature when only the photos had to be loaded with the retry button', async () => {
  server.answer('lights', { passed: true })
  server.bump()
  server.failing = ['media']
  await loadRecord()
  fireEvent.click(screen.getByRole('button', { name: /Prüfen/ }))
  server.failing = []
  fireEvent.click(await screen.findByRole('button', { name: text.actions.retry }))
  await settle()
  await signOnReview()
  fireEvent.click(screen.getByTestId('check-in-complete'))

  await waitFor(() => expect(server.completions).toBe(1))
  expect(toast.error).not.toHaveBeenCalled()
})

it('does not count a reload as done that waits for the network', async () => {
  server.answer('lights', { passed: false, notes: 'Links defekt' })
  server.bump()
  server.afterRecordRead = () => onlineManager.setOnline(false)
  const before = { ...server.reads }
  await loadRecord()
  expect(server.reads).toEqual(before)
  await signOnReview()
  fireEvent.click(screen.getByTestId('check-in-complete'))
  await waitFor(() => expect(toast.error).toHaveBeenCalledWith(text.errors.generic))
  act(() => onlineManager.setOnline(true))

  expect(await screen.findByText(/Links defekt/)).toBeInTheDocument()
  expect(await screen.findByTestId('check-in-signature-error')).toBeInTheDocument()
  expect(server.record.signature_media_id).toBeNull()
  expect(server.completions).toBe(0)
})

describe('a note that a colleague changes too', () => {
  const note = () => screen.getByRole('textbox', { name: /Hupe/ })
  const changed = (value: string) => deWorkshop.orderHeader.pickup.changed.replace('{{value}}', value)
  const type = (value: string) => fireEvent.change(note(), { target: { value } })
  const colleagueWrites = (notes: string) => {
    server.answer('horn', { notes })
    server.bump()
  }

  it('shows the new note after the own one was saved, and leaving the field saves nothing', async () => {
    type('Meine')
    fireEvent.blur(note())
    await waitFor(() => expect(server.items[1].notes).toBe('Meine'))
    await settle()
    colleagueWrites('Koll')
    await loadRecord()
    expect(note()).toHaveValue('Koll')

    const { revision } = server.record
    fireEvent.focus(note())
    fireEvent.blur(note())
    await settle()
    expect(server.items[1].notes).toBe('Koll')
    expect(server.record.revision).toBe(revision)
    expect(screen.queryByTestId('inspection-note-changed')).toBeNull()
  })

  it('keeps an unsaved own text, names the new note, and still names it after the own one was saved', async () => {
    type('Meine')
    colleagueWrites('Koll')
    await loadRecord()
    expect(note()).toHaveValue('Meine')
    expect(screen.getByTestId('inspection-note-changed')).toHaveTextContent(changed('Koll'))
    expect(server.items[1].notes).toBe('Koll')

    fireEvent.blur(note())
    await waitFor(() => expect(server.items[1].notes).toBe('Meine'))
    await settle()
    expect(screen.getByTestId('inspection-note-changed')).toHaveTextContent(changed('Koll'))
  })

  it('does not overwrite a new note the page learns of only when saving, and keeps the own text', async () => {
    colleagueWrites('Koll')
    type('Meine')
    fireEvent.blur(note())

    expect(await screen.findByTestId('inspection-note-changed')).toHaveTextContent(changed('Koll'))
    expect(note()).toHaveValue('Meine')
    expect(server.items[1].notes).toBe('Koll')
  })
})
