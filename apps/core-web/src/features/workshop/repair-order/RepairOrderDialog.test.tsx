import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { accessForRole } from '@/access/test-access'
import { repairOrderKey, type RepairOrderState } from '@/api/workshop-repair-order'
import { registerGermanUiForTests } from '@/test/german-ui'
import deWorkshop from '../../../../../../locales/de/workshop.json'
import { RepairOrderDialogHost } from './RepairOrderDialogHost'
import { draft, repairOrderState } from './repair-order-test-server'

const mocks = vi.hoisted(() => ({ fetch: vi.fn(), printPdf: vi.fn() }))
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }))
vi.mock('@/api/client', () => ({ fetchWithAuth: mocks.fetch }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole('ADMIN') }))
vi.mock('@/features/workshop/check-in/print-pdf', () => ({ printPdf: mocks.printPdf }))

registerGermanUiForTests()

const text = deWorkshop.repairOrder
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status })
const ORDER = { id: 'order-1', order_number: 'WO-SYNTH-1', status: 'INTAKE' } as const
let state: RepairOrderState
let sent: { url: string; body: Record<string, unknown> }[]
let signAnswer: () => Response
let client: QueryClient

beforeEach(() => {
  sent = []
  state = repairOrderState()
  signAnswer = () => json(201, { id: 'ro-1' })
  mocks.fetch.mockImplementation(async (url: string, init?: RequestInit) => {
    if (init?.method !== 'POST') return url.endsWith('/pdf') ? new Response('pdf') : json(200, state)
    sent.push({ url, body: JSON.parse(String(init.body)) })
    return url.endsWith('/sign') ? signAnswer() : json(201, { id: 'ro-2' })
  })
  mocks.printPdf.mockImplementation(async (load: () => Promise<Blob>) => {
    await load()
  })
  // jsdom has neither layout nor a canvas.
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
  vi.spyOn(HTMLCanvasElement.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 600, 160))
  HTMLCanvasElement.prototype.toBlob = (done) => done(new Blob(['ink'], { type: 'image/png' }))
  HTMLCanvasElement.prototype.setPointerCapture = vi.fn()
  HTMLCanvasElement.prototype.hasPointerCapture = () => false
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.clearAllMocks()
})

function Where() {
  return <output data-testid="where">{useLocation().search}</output>
}

function open(entry: 'tablet' | 'check-in' = 'tablet') {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[`/workshop/orders/order-1?repairOrder=${entry}`]}>
        <RepairOrderDialogHost order={ORDER} />
        <Where />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

function draw() {
  const canvas = screen.getByTestId('check-in-signature-canvas')
  fireEvent.pointerDown(canvas, { pointerId: 1, clientX: 10, clientY: 10 })
  fireEvent.pointerMove(canvas, { pointerId: 1, clientX: 90, clientY: 60 })
  fireEvent.pointerUp(canvas, { pointerId: 1 })
}

const button = (name: string) => screen.getByRole('button', { name })
const radio = (name: string | RegExp) => screen.getByRole('radio', { name })

describe('RepairOrderDialog (AUT-4909)', () => {
  it('shows what is signed and preselects no price without lines and limit', async () => {
    open()
    await screen.findByRole('dialog')

    expect(screen.getByRole('dialog')).toHaveTextContent('Alex Muster, Testweg 1, 1010 Wien')
    expect(screen.getByRole('dialog')).toHaveTextContent('Bremsen prüfen')
    // The same option is off while only some lines lack a price, so it must not say that none has one.
    expect(radio(text.price.noLines)).toBeDisabled()
    expect(radio(text.price.noLines)).toHaveAccessibleName(/teilweise/)
    expect(radio(text.price.upperLimit)).not.toBeChecked()
    expect(radio(text.price.byEffort)).not.toBeChecked()
    draw()
    expect(button(text.sign)).toBeDisabled()
    expect(button(text.print)).toBeDisabled()
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent(text.missing.price)
  })

  it('preselects the entered lines, and the limit of the order over them', async () => {
    state = repairOrderState({ draft: draft({ linesTotalGrossCents: 12000 }) })
    open()
    expect(await screen.findByRole('radio', { name: /Laut Positionen/ })).toBeChecked()
    cleanup()

    state = repairOrderState({ draft: draft({ linesTotalGrossCents: 12000, approvalLimitCents: 50000 }) })
    open()
    expect(await screen.findByRole('radio', { name: text.price.upperLimit })).toBeChecked()
    expect(screen.getByLabelText(new RegExp(text.price.limit))).toHaveValue('500,00')
  })

  it('signs with the chosen upper limit, and the channel of the way in', async () => {
    open('check-in')
    await screen.findByRole('dialog')
    fireEvent.click(radio(text.price.upperLimit))
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent(text.missing.limit)
    fireEvent.change(screen.getByLabelText(new RegExp(text.price.limit)), { target: { value: '350' } })
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent(text.missing.signature)
    draw()
    fireEvent.click(button(text.sign))

    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(text.signed))
    expect(sent).toEqual([
      {
        url: '/api/workshop/orders/order-1/repair-orders/sign',
        body: expect.objectContaining({
          priceMode: 'UPPER_LIMIT',
          upperLimitCents: 35000,
          locale: 'de',
          signedByName: 'Alex Muster',
          contentSha256: 'a'.repeat(64),
          channel: 'CHECK_IN',
          signature: expect.stringMatching(/^data:image\/png;base64,/),
        }),
      },
    ])
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent(/^$/))
  })

  it('clears the signature when the order changed while the customer signed', async () => {
    open()
    await screen.findByRole('dialog')
    fireEvent.click(radio(text.price.byEffort))
    draw()
    expect(button(text.sign)).toBeEnabled()

    state = repairOrderState({ draft: draft({ contentSha256: 'b'.repeat(64) }) })
    await act(() => client.invalidateQueries({ queryKey: repairOrderKey('order-1') }))

    await waitFor(() => expect(screen.getByTestId('disabled-reason')).toHaveTextContent(text.missing.signature))
    expect(button(text.sign)).toBeDisabled()
  })

  it('shows the terms of the chosen language, and no section when they are empty', async () => {
    state = repairOrderState({ draft: draft({ terms: { version: 3, de: 'Synthetische Bedingung', en: '' } }) })
    open()
    expect(await screen.findByTestId('repair-order-terms')).toHaveTextContent('Synthetische Bedingung')

    fireEvent.click(radio(text.languages.en))

    expect(screen.queryByTestId('repair-order-terms')).not.toBeInTheDocument()
  })

  it('prints the sheet for paper without a signature', async () => {
    open()
    await screen.findByRole('dialog')
    fireEvent.click(radio(text.price.byEffort))
    fireEvent.click(button(text.print))

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(sent).toEqual([{ url: '/api/workshop/orders/order-1/repair-orders/print', body: { locale: 'de', priceMode: 'BY_EFFORT' } }])
    expect(mocks.fetch).toHaveBeenCalledWith('/api/workshop/orders/order-1/repair-orders/ro-2/pdf')
  })

  it('reads the order again when signing is refused, so the next signature counts', async () => {
    signAnswer = () => {
      state = repairOrderState({ draft: draft({ contentSha256: 'b'.repeat(64) }) })
      return json(409, { code: 'WORKSHOP_REPAIR_ORDER_CONTENT_CHANGED' })
    }
    open()
    await screen.findByRole('dialog')
    fireEvent.click(radio(text.price.byEffort))
    draw()
    fireEvent.click(button(text.sign))

    await waitFor(() => expect(toast.error).toHaveBeenCalled())
    await waitFor(() => expect(screen.getByTestId('disabled-reason')).toHaveTextContent(text.missing.signature))
    signAnswer = () => json(201, { id: 'ro-1' })
    draw()
    fireEvent.click(button(text.sign))

    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(text.signed))
    expect(sent.at(-1)?.body.contentSha256).toBe('b'.repeat(64))
  })

  it('offers no second print while the sheet is still loading', async () => {
    mocks.printPdf.mockImplementation(() => new Promise(() => undefined))
    open()
    await screen.findByRole('dialog')
    fireEvent.click(radio(text.price.byEffort))
    fireEvent.click(button(text.print))

    await waitFor(() => expect(button(text.print)).toBeDisabled())
  })

  it('does not open after the check-in when no signature is needed', async () => {
    state = repairOrderState({ needed: false, approvedEstimate: true })
    open('check-in')

    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent(/^$/))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('does not open for an internal order', async () => {
    state = repairOrderState({ isInternal: true, needed: false })
    open()

    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent(/^$/))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })
})
