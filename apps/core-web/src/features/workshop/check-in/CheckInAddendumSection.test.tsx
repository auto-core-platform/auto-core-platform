import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { accessForRole } from '@/access/test-access'
import { i18n } from '@/lib/i18n'

import enWorkshop from '../../../../../../locales/en/workshop.json'
import { CheckInAddendumSection } from './CheckInAddendumSection'

const mocks = vi.hoisted(() => ({
  fetch: vi.fn(),
  role: 'ADMIN' as 'ADMIN' | 'TECH',
  toastError: vi.fn(),
}))
vi.mock('@/api/client', () => ({ fetchWithAuth: mocks.fetch }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(mocks.role) }))
vi.mock('@/api/auth-session', () => ({ useAuthSession: () => ({ data: { activeRole: mocks.role } }) }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: mocks.toastError } }))

const unsigned = {
  id: 'a1',
  text: 'Delle am Heck',
  zone_id: 'BOOT',
  damage_type: 'DENT',
  created_at: new Date().toISOString(),
  created_by_name: 'Advisor',
  signed_by_name: null,
  photo_urls: ['https://example.test/delle.jpg'],
}
const signed = { ...unsigned, id: 'a2', text: 'Zweiter Schlüssel', zone_id: null, damage_type: null, photo_urls: [], signed_by_name: 'Pilot Customer' }
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })

let list: unknown[] = []

beforeEach(() => {
  mocks.role = 'ADMIN'
  mocks.toastError.mockReset()
  list = []
  mocks.fetch.mockReset()
  mocks.fetch.mockImplementation(async (_url: string, init?: RequestInit) =>
    init?.method === 'POST' ? json(unsigned, 201) : json({ data: list }),
  )
})
afterEach(async () => {
  cleanup()
  await i18n.changeLanguage('de')
})

function renderSection(cancelled = false) {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>
        <CheckInAddendumSection orderId="order-1" cancelled={cancelled} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

const openDialog = async () => {
  fireEvent.click(await screen.findByTestId('check-in-addendum-add'))
  await screen.findByRole('dialog')
}
const save = () => screen.getByRole('button', { name: 'Speichern' })
const postedForm = () => mocks.fetch.mock.calls.find(([, init]) => init?.method === 'POST')?.[1]?.body as FormData

describe('CheckInAddendumSection (AUT-3916)', () => {
  it('shows the empty state and the add button', async () => {
    renderSection()
    expect(await screen.findByText('Noch keine Nachträge.')).toBeInTheDocument()
    expect(screen.getByTestId('check-in-addendum-add')).toHaveTextContent('Nachtrag hinzufügen')
  })

  it('lists addenda with damage, photo, staff name and whether the customer signed', async () => {
    list = [unsigned, signed]
    renderSection()
    const [first, second] = await screen.findAllByTestId('check-in-addendum')
    expect(first).toHaveTextContent('Advisor')
    expect(first).toHaveTextContent('Delle am Heck')
    expect(first).toHaveTextContent('Ohne Unterschrift des Kunden ergänzt')
    expect(first.querySelector('img')).toHaveAttribute('src', 'https://example.test/delle.jpg')
    expect(second).toHaveTextContent('Unterschrieben von Pilot Customer')
    expect(screen.queryByRole('button', { name: /bearbeiten|entfernen/i })).not.toBeInTheDocument()
  })

  it('shows the load error with a reload button', async () => {
    mocks.fetch.mockResolvedValue(json({ message: 'boom' }, 500))
    renderSection()
    expect(await screen.findByText('Nachträge konnten nicht geladen werden.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Erneut laden' })).toBeInTheDocument()
  })

  it('saves text and photo without a signature and says so beforehand', async () => {
    renderSection()
    await openDialog()
    expect(save()).toBeDisabled()
    expect(save()).toHaveAccessibleDescription('Nachtrag eingeben')
    expect(screen.getByRole('dialog')).toHaveTextContent('Ohne Unterschrift des Kunden ergänzt')

    fireEvent.change(screen.getByRole('textbox', { name: 'Nachtrag' }), { target: { value: ' Delle am Heck ' } })
    const photo = new File(['x'], 'delle.jpg', { type: 'image/jpeg' })
    fireEvent.change(screen.getByTestId('check-in-addendum-photo-input'), { target: { files: [photo] } })
    expect(await screen.findByAltText('Foto 1 zum Nachtrag')).toBeInTheDocument()
    fireEvent.click(save())

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    const form = postedForm()
    expect(form.get('text')).toBe('Delle am Heck')
    expect(form.getAll('photos')).toHaveLength(1)
    expect(form.get('signature')).toBeNull()
    expect(form.get('signed_by_name')).toBeNull()
  })

  it('asks for name and drawing once the customer signs', async () => {
    renderSection()
    await openDialog()
    fireEvent.change(screen.getByRole('textbox', { name: 'Nachtrag' }), { target: { value: 'Delle' } })
    fireEvent.click(screen.getByRole('checkbox', { name: 'Kunde unterschreibt' }))
    expect(save()).toHaveAccessibleDescription('Name des Kunden eingeben')
    fireEvent.change(screen.getByRole('textbox', { name: /Name des Kunden/ }), { target: { value: 'Pilot Customer' } })
    expect(save()).toHaveAccessibleDescription('Unterschrift fehlt')
  })

  it.each([
    ['the text', () => fireEvent.change(screen.getByRole('textbox', { name: 'Nachtrag' }), { target: { value: 'Delle und Kratzer' } })],
    ['the photos', () => fireEvent.change(screen.getByTestId('check-in-addendum-photo-input'), { target: { files: [new File(['x'], 'neu.jpg', { type: 'image/jpeg' })] } })],
  ])('drops the signature when %s changes after signing', async (_what, change) => {
    HTMLCanvasElement.prototype.setPointerCapture = vi.fn()
    HTMLCanvasElement.prototype.hasPointerCapture = () => false
    renderSection()
    await openDialog()
    fireEvent.change(screen.getByRole('textbox', { name: 'Nachtrag' }), { target: { value: 'Delle' } })
    fireEvent.click(screen.getByRole('checkbox', { name: 'Kunde unterschreibt' }))
    fireEvent.change(screen.getByRole('textbox', { name: /Name des Kunden/ }), { target: { value: 'Pilot Customer' } })
    const canvas = screen.getByTestId('check-in-addendum-canvas')
    fireEvent.pointerDown(canvas, { pointerId: 1, clientX: 2, clientY: 2 })
    fireEvent.pointerMove(canvas, { pointerId: 1, clientX: 20, clientY: 20 })
    fireEvent.pointerUp(canvas, { pointerId: 1 })
    expect(save()).toBeEnabled()

    change()
    await waitFor(() => expect(save()).toHaveAccessibleDescription('Unterschrift fehlt'))
  })

  it('keeps the input after an already stored attempt and saves it under a new id', async () => {
    mocks.fetch.mockImplementation(async (_url: string, init?: RequestInit) =>
      init?.method === 'POST' ? json({ code: 'CHECK_IN_ADDENDUM_CHANGED' }, 409) : json({ data: [unsigned] }),
    )
    renderSection()
    await openDialog()
    fireEvent.change(screen.getByRole('textbox', { name: 'Nachtrag' }), { target: { value: 'Delle und Kratzer' } })
    fireEvent.click(save())
    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith(expect.stringContaining('bereits gespeichert')))
    await waitFor(() => expect(save()).toBeEnabled())
    fireEvent.click(save())
    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledTimes(2))

    const ids = mocks.fetch.mock.calls.filter(([, init]) => init?.method === 'POST').map(([, init]) => (init.body as FormData).get('id'))
    expect(new Set(ids).size).toBe(2)
    expect(screen.getByRole('textbox', { name: 'Nachtrag' })).toHaveValue('Delle und Kratzer')
  })

  it('keeps the dialog open and shows the reason when saving is refused', async () => {
    mocks.fetch.mockImplementation(async (_url: string, init?: RequestInit) =>
      init?.method === 'POST' ? json({ code: 'CHECK_IN_ADDENDUM_LIMIT' }, 409) : json({ data: [] }),
    )
    renderSection()
    await openDialog()
    fireEvent.change(screen.getByRole('textbox', { name: 'Nachtrag' }), { target: { value: 'Delle' } })
    fireEvent.click(save())
    await waitFor(() =>
      expect(mocks.toastError).toHaveBeenCalledWith('Zu dieser Annahme können keine weiteren Nachträge ergänzt werden.'),
    )
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })

  it('offers no button on a cancelled order or without the right', async () => {
    renderSection(true)
    await screen.findByText('Noch keine Nachträge.')
    expect(screen.queryByTestId('check-in-addendum-add')).not.toBeInTheDocument()
    cleanup()

    mocks.role = 'TECH'
    renderSection()
    await screen.findByText('Noch keine Nachträge.')
    expect(screen.queryByTestId('check-in-addendum-add')).not.toBeInTheDocument()
  })

  it('is English when the UI is English', async () => {
    i18n.addResourceBundle('en', 'workshop', enWorkshop, true, true)
    await i18n.changeLanguage('en')
    renderSection()
    expect(await screen.findByText('No addenda yet.')).toBeInTheDocument()
    expect(screen.getByTestId('check-in-addendum-add')).toHaveTextContent('Add addendum')
  })
})
