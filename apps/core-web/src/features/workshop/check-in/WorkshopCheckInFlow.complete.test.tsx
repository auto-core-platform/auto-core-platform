import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import { workshopCheckInKeys } from '@/api/workshop-check-in'
import deWorkshop from '../../../../../../locales/de/workshop.json'
import { WorkshopCheckInFlow } from './WorkshopCheckInFlow'

const mocks = vi.hoisted(() => ({
  fetch: vi.fn(),
}))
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
    completeFails: false,
    completeCalls: 0,
    signatures: 0,
    completions: [] as unknown[],
    absentRequests: [] as unknown[],
    /** Runs once, before the page hears that the signature is stored. */
    afterSignature: () => {},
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
      const { afterSignature } = server
      server.afterSignature = () => {}
      afterSignature()
      return json(201, { id, purpose: 'CHECK_IN_SIGNATURE' })
    }
    if (url.endsWith('/check-in/complete-without-customer')) {
      server.completeCalls += 1
      server.beforeComplete()
      server.beforeComplete = () => {}
      const body = JSON.parse(String(init?.body))
      if (stale(body.expected_revision)) return conflict()
      server.absentRequests.push(body)
      server.change({ status: 'COMPLETED', customer_absent_reason: body.reason, recorded_by_name: 'Sam Berater' })
      return json(200, server.record)
    }
    if (url.endsWith('/check-in/complete')) {
      server.completeCalls += 1
      if (server.completeFails) return json(500, {})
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
let client: QueryClient

beforeEach(async () => {
  // jsdom has neither layout nor a canvas.
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
  vi.spyOn(HTMLCanvasElement.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 600, 160))
  HTMLCanvasElement.prototype.toBlob = (done) => done(new Blob(['ink'], { type: 'image/png' }))
  HTMLCanvasElement.prototype.setPointerCapture = vi.fn()
  HTMLCanvasElement.prototype.hasPointerCapture = () => false
  server = createServer()
  await open()
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.clearAllMocks()
})

function Where() {
  const { pathname, search } = useLocation()
  return <output data-testid="where">{pathname + search}</output>
}

async function open() {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(<QueryClientProvider client={client}><MemoryRouter><WorkshopCheckInFlow orderId="order-1" /><Where /></MemoryRouter></QueryClientProvider>)
  await waitFor(() => expect(document.getElementById('check-in-fuel')).toHaveValue(60))
}
const refetch = () => act(async () => {
  await client.invalidateQueries({ queryKey: workshopCheckInKeys.record('order-1') })
  // The query hands its result to the page in the next task.
  await new Promise((resolve) => setTimeout(resolve, 20))
})
const reload = async () => {
  cleanup()
  await open()
}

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

it('does not complete with a change that comes right after the signature was uploaded', async () => {
  await signOnReview()
  server.afterSignature = () => server.change({ items_left: 'Kindersitz' })
  await complete()
  await askedToSignAgain()

  await sign()
  await complete()
  await waitFor(() => expect(server.completions).toEqual(['signature-2']))
  expect(server.record).toMatchObject({ status: 'COMPLETED', items_left: 'Kindersitz' })
})

it('blames nobody when only the answer to the own signature upload was lost', async () => {
  await signOnReview()
  server.afterSignature = () => { throw new TypeError('Failed to fetch') }
  await complete()
  await waitFor(() => expect(toast.error).toHaveBeenCalledWith(text.errors.generic))
  await complete()
  await waitFor(() => expect(toast.error).toHaveBeenCalledWith(text.complete.changedUnknown))
  expect(toast.error).not.toHaveBeenCalledWith(text.complete.changed)
  await needsNewSignature()
  expect(server.completions).toEqual([])

  await sign()
  await complete()
  await waitFor(() => expect(server.completions).toEqual(['signature-2']))
})

it('completes with the same signature when the first try failed and nobody changed anything', async () => {
  server.completeFails = true
  await signOnReview()
  await complete()
  await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1))
  server.completeFails = false
  await complete()

  await waitFor(() => expect(server.record.status).toBe('COMPLETED'))
  expect(toast.error).not.toHaveBeenCalledWith(text.complete.changed)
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

/** The review step after a visit elsewhere: whatever signature the server holds, the customer has not signed this version. */
const needsNewSignature = async () => {
  if (!screen.queryByTestId('check-in-signature-canvas')) fireEvent.click(screen.getByRole('button', { name: /Prüfen/ }))
  await screen.findByTestId('check-in-signature-error')
  expect(screen.getByRole('button', { name: text.complete.action })).toBeDisabled()
}

describe('a signature that was uploaded before the check-in could be completed', () => {
  it('does not count after a reload, when a colleague has changed a field since', async () => {
    server.completeFails = true
    await signOnReview()
    await complete()
    await waitFor(() => expect(toast.error).toHaveBeenCalled())
    expect(server.record.signature_media_id).toBe('signature-1')
    server.change({ items_left: 'Kindersitz' })
    await reload()

    await needsNewSignature()
  })

  it('does not come back when the colleague saves twice and the page loads the record each time', async () => {
    server.completeFails = true
    await signOnReview()
    await complete()
    await waitFor(() => expect(toast.error).toHaveBeenCalled())
    for (const items_left of ['Kindersitz', 'Kindersitz, Regenschirm']) {
      server.change({ items_left })
      await refetch()
    }

    await needsNewSignature()
    // The server still names the old signature on the changed check-in.
    expect(server.record).toMatchObject({ signature_media_id: 'signature-1', items_left: 'Kindersitz, Regenschirm' })
    expect(server.completions).toEqual([])
  })

  it('does not count after a reload when the page has asked to sign again', async () => {
    await signOnReview()
    server.beforeComplete = () => server.change({ items_left: 'Kindersitz' })
    await complete()
    await askedToSignAgain()
    await reload()

    await needsNewSignature()
  })
})

describe('completing', () => {
  it('sends once and shows no error when the button is clicked twice', async () => {
    await signOnReview()
    const button = screen.getByRole('button', { name: text.complete.action })
    await waitFor(() => expect(button).toBeEnabled())
    // Both clicks before the page renders again.
    act(() => {
      button.click()
      button.click()
    })
    await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1))

    expect(server.signatures).toBe(1)
    expect(server.completeCalls).toBe(1)
    expect(toast.error).not.toHaveBeenCalled()
  })

  it('goes on to the repair order after the customer signed the condition (AUT-4909)', async () => {
    await signOnReview()
    await complete()

    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent('/workshop/orders/order-1?repairOrder=check-in'))
  })
})

describe('when the customer is not present (AUT-3913)', () => {
  async function chooseAbsent() {
    fireEvent.click(screen.getByRole('button', { name: /Prüfen/ }))
    fireEvent.click(await screen.findByRole('checkbox', { name: text.absent.toggle }))
  }

  it('WHEN completing without a reason THEN the reason is named and nothing is sent', async () => {
    await chooseAbsent()

    expect(screen.getByRole('button', { name: text.complete.action })).toBeDisabled()
    expect(screen.getByTestId('check-in-footer-reason')).toHaveTextContent(text.complete.fields.absenceReason)
    expect(screen.getByTestId('check-in-absence-reason-error')).toHaveTextContent(text.absent.reasonRequired)
    expect(screen.queryByTestId('check-in-signature-slot')).not.toBeInTheDocument()
    expect(server.completeCalls).toBe(0)
  })

  it('WHEN completed with "Schlüsseleinwurf" THEN only the reason is sent and the record says who took it in', async () => {
    await chooseAbsent()
    fireEvent.click(screen.getByRole('radio', { name: text.absent.reasons.KEY_DROP }))
    await complete()

    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(text.complete.success))
    expect(server.absentRequests).toEqual([
      expect.objectContaining({ reason: 'KEY_DROP', acknowledgement_version: 'check-in-customer-absent-v1' }),
    ])
    expect(server.signatures).toBe(0)
    await waitFor(() => expect(screen.getByTestId('where').textContent).toBe('/workshop/orders/order-1'))

    await reload()
    fireEvent.click(screen.getByRole('button', { name: /Prüfen/ }))
    const record = await screen.findByTestId('check-in-absent-record')
    expect(record).toHaveTextContent(text.absent.toggle)
    expect(record).toHaveTextContent(text.absent.reasons.KEY_DROP)
    expect(record).toHaveTextContent('Sam Berater')
    expect(screen.queryByTestId('check-in-signature-slot')).not.toBeInTheDocument()
  })

  it('WHEN a colleague changed the check-in THEN the page asks to check again instead of to sign', async () => {
    await chooseAbsent()
    fireEvent.click(screen.getByRole('radio', { name: text.absent.reasons.TOWING }))
    server.beforeComplete = () => server.change({ items_left: 'Kindersitz' })
    await complete()

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(text.absent.changed))
    expect(server.absentRequests).toEqual([])
  })

  it('WHEN the choice is taken back THEN the signature is asked for again', async () => {
    await chooseAbsent()
    fireEvent.click(screen.getByRole('checkbox', { name: text.absent.toggle }))

    expect(screen.getByTestId('check-in-signature-slot')).toBeInTheDocument()
    expect(screen.getByTestId('check-in-footer-reason')).toHaveTextContent(text.complete.fields.signature)
  })
})
