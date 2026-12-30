import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useState } from 'react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { registerGermanUiForTests } from '@/test/german-ui'
import TyreLabelScannerSheet from './TyreLabelScannerSheet'

const mocks = vi.hoisted(() => ({
  resolve: vi.fn(),
  switchSite: vi.fn(),
  detect: vi.fn(),
  activeSiteId: 'site-a',
}))

vi.mock('@/api/tyre-storage', () => ({ resolveTyreSetCode: mocks.resolve }))
vi.mock('@/api/auth-session', () => ({
  useAuthSession: () => ({ data: { activeSiteId: mocks.activeSiteId, tyreQrScanEnabled: true } }),
}))
vi.mock('@/api/sites', () => ({
  useSetActiveSite: () => ({ mutateAsync: mocks.switchSite, isPending: false }),
}))
vi.mock('./load-qr-detector', () => ({
  loadQrDetector: async () => ({ detect: mocks.detect }),
}))

registerGermanUiForTests()

const SET_ID = '3f2a9c1e-5b7d-4e86-9a10-c2d4e6f80a1b'
let stopTrack: ReturnType<typeof vi.fn>

function LocationProbe() {
  const location = useLocation()
  return <p data-testid="path">{location.pathname}</p>
}

/** Like the shell host: closing unmounts the sheet. */
function ClosableSheet({ initialCode, onClose }: { initialCode: string | null; onClose: () => void }) {
  const [open, setOpen] = useState(true)
  if (!open) return null
  return (
    <TyreLabelScannerSheet
      initialCode={initialCode}
      onClose={() => {
        onClose()
        setOpen(false)
      }}
    />
  )
}

function renderSheet(onClose = vi.fn(), initialCode: string | null = null) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/workshop/tyre-storage']}>
        <Routes>
          <Route path="*" element={<LocationProbe />} />
        </Routes>
        <ClosableSheet initialCode={initialCode} onClose={onClose} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
  return onClose
}

function mockCamera(result: 'granted' | 'denied') {
  stopTrack = vi.fn()
  const stream = { getTracks: () => [{ stop: stopTrack }], getVideoTracks: () => [{ stop: stopTrack }] }
  const getUserMedia =
    result === 'granted'
      ? vi.fn().mockResolvedValue(stream)
      : vi.fn().mockRejectedValue(Object.assign(new Error('denied'), { name: 'NotAllowedError' }))
  Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia }, configurable: true })
  HTMLMediaElement.prototype.play = vi.fn().mockResolvedValue(undefined)
}

describe('TyreLabelScannerSheet (AUT-1136)', () => {
  beforeEach(() => {
    mocks.resolve.mockReset()
    mocks.switchSite.mockReset().mockResolvedValue(undefined)
    mocks.detect.mockReset().mockResolvedValue([])
    mocks.activeSiteId = 'site-a'
  })
  afterEach(cleanup)

  it('opens the set through the router when a valid code is scanned', async () => {
    mockCamera('granted')
    mocks.resolve.mockResolvedValue({ id: SET_ID, siteId: 'site-a', siteName: 'Wien' })
    mocks.detect.mockResolvedValue([{ rawValue: `https://app.example/workshop/tyre-storage/${SET_ID}` }])
    const onClose = renderSheet()

    await waitFor(() => expect(screen.getByTestId('path')).toHaveTextContent(`/workshop/tyre-storage/${SET_ID}`))
    expect(mocks.resolve).toHaveBeenCalledWith(`https://app.example/workshop/tyre-storage/${SET_ID}`)
    expect(onClose).toHaveBeenCalled()
  })

  it('opens only its own route and never assigns, opens or fetches the decoded foreign URL', async () => {
    mockCamera('granted')
    const decoded = `https://evil.example/workshop/tyre-storage/${SET_ID}`
    mocks.resolve.mockResolvedValue({ id: SET_ID, siteId: 'site-a', siteName: 'Wien' })
    mocks.detect.mockResolvedValue([{ rawValue: decoded }])
    const openSpy = vi.spyOn(window, 'open').mockReturnValue(null)
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('no network'))
    const assign = vi.fn()
    const originalLocation = window.location
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: { ...originalLocation, assign, replace: assign, origin: originalLocation.origin, href: originalLocation.href },
    })

    renderSheet()
    await waitFor(() => expect(screen.getByTestId('path')).toHaveTextContent(`/workshop/tyre-storage/${SET_ID}`))

    expect(mocks.resolve).toHaveBeenCalledTimes(1)
    expect(mocks.resolve).toHaveBeenCalledWith(decoded)
    expect(assign).not.toHaveBeenCalled()
    expect(openSpy).not.toHaveBeenCalled()
    expect(fetchSpy).not.toHaveBeenCalled()
    Object.defineProperty(window, 'location', { configurable: true, value: originalLocation })
    openSpy.mockRestore()
    fetchSpy.mockRestore()
  })

  it('focuses the labelled code field when the camera is denied, never "Close"', async () => {
    mockCamera('denied')
    renderSheet()
    const field = await screen.findByLabelText('Code')
    await waitFor(() => expect(field).toHaveFocus())
    expect(screen.getByText('Code', { selector: 'label' })).toBeInTheDocument()
  })

  it('shows the manual code field when camera permission is denied and opens the set from it', async () => {
    mockCamera('denied')
    mocks.resolve.mockResolvedValue({ id: SET_ID, siteId: 'site-a', siteName: 'Wien' })
    renderSheet()

    expect(await screen.findByText('Kein Kamerazugriff. Code eingeben.')).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Code'), { target: { value: '3f2a9c1e' } })
    fireEvent.click(screen.getByRole('button', { name: 'Öffnen' }))

    await waitFor(() => expect(screen.getByTestId('path')).toHaveTextContent(`/workshop/tyre-storage/${SET_ID}`))
    expect(mocks.resolve).toHaveBeenCalledWith('3f2a9c1e')
  })

  it.each(['TS-000036', '36', '038AB8D5'])('sends the typed number "%s" and opens the set', async (typed) => {
    mockCamera('denied')
    mocks.resolve.mockResolvedValue({ id: SET_ID, siteId: 'site-a', siteName: 'Wien' })
    renderSheet()

    fireEvent.change(await screen.findByLabelText('Code'), { target: { value: typed } })
    fireEvent.click(screen.getByRole('button', { name: 'Öffnen' }))

    await waitFor(() => expect(screen.getByTestId('path')).toHaveTextContent(SET_ID))
    expect(mocks.resolve).toHaveBeenCalledWith(typed)
  })

  it('names an example number in the code field', async () => {
    mockCamera('denied')
    renderSheet()

    expect(await screen.findByLabelText('Code')).toHaveAttribute('placeholder', 'z. B. TS-000036')
  })

  it('shows a not-found message for an unknown code and stays on the page', async () => {
    mockCamera('denied')
    mocks.resolve.mockRejectedValue(Object.assign(new Error('x'), { status: 404, data: { code: 'TYRE_SET_NOT_FOUND' } }))
    renderSheet()

    fireEvent.change(await screen.findByLabelText('Code'), { target: { value: 'ABCDEF12' } })
    fireEvent.click(screen.getByRole('button', { name: 'Öffnen' }))

    expect(await screen.findByText('Kein Reifensatz gefunden')).toBeInTheDocument()
    expect(screen.getByTestId('path')).toHaveTextContent('/workshop/tyre-storage')
    expect(screen.getByTestId('path')).not.toHaveTextContent(SET_ID)
  })

  it('keeps scanning after a failed lookup and opens the next valid label', async () => {
    mockCamera('granted')
    const foreign = 'https://other.example/x'
    const valid = `https://app.example/workshop/tyre-storage/${SET_ID}`
    mocks.resolve.mockImplementation(async (text: string) => {
      if (text === foreign) throw Object.assign(new Error('x'), { data: { code: 'TYRE_SET_NOT_FOUND' } })
      return { id: SET_ID, siteId: 'site-a', siteName: 'Wien' }
    })
    mocks.detect.mockResolvedValue([{ rawValue: foreign }])
    renderSheet()

    expect(await screen.findByText('Kein Reifensatz gefunden')).toBeInTheDocument()
    await new Promise((resolve) => setTimeout(resolve, 600))
    expect(mocks.resolve.mock.calls.filter(([text]) => text === foreign)).toHaveLength(1)

    mocks.detect.mockResolvedValue([{ rawValue: valid }])
    await waitFor(() => expect(screen.getByTestId('path')).toHaveTextContent(SET_ID))
  })

  it('stops every camera track when the sheet closes', async () => {
    mockCamera('granted')
    renderSheet()
    await waitFor(() => expect(mocks.detect).toHaveBeenCalled())

    expect(stopTrack).not.toHaveBeenCalled()
    fireEvent.click(screen.getAllByRole('button', { name: 'Schließen' })[0])

    await waitFor(() => expect(stopTrack).toHaveBeenCalled())
    expect(screen.queryByText('Etikett scannen')).not.toBeInTheDocument()
  })

  it('asks before switching when the set is on another accessible site', async () => {
    mockCamera('denied')
    mocks.resolve.mockResolvedValue({ id: SET_ID, siteId: 'site-b', siteName: 'Graz' })
    renderSheet()

    fireEvent.change(await screen.findByLabelText('Code'), { target: { value: '3F2A9C1E' } })
    fireEvent.click(screen.getByRole('button', { name: 'Öffnen' }))

    expect(await screen.findByText('Standort wechseln?')).toBeInTheDocument()
    expect(screen.getByText('Graz')).toBeInTheDocument()
    expect(mocks.switchSite).not.toHaveBeenCalled()
    expect(screen.getByTestId('path')).not.toHaveTextContent(SET_ID)

    fireEvent.click(screen.getByRole('button', { name: 'Wechseln' }))
    await waitFor(() => expect(mocks.switchSite).toHaveBeenCalledWith('site-b'))
    await waitFor(() => expect(screen.getByTestId('path')).toHaveTextContent(SET_ID))
  })

  it('does not switch the site when the prompt is cancelled', async () => {
    mockCamera('denied')
    mocks.resolve.mockResolvedValue({ id: SET_ID, siteId: 'site-b', siteName: 'Graz' })
    renderSheet()
    fireEvent.change(await screen.findByLabelText('Code'), { target: { value: '3F2A9C1E' } })
    fireEvent.click(screen.getByRole('button', { name: 'Öffnen' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Abbrechen' }))

    expect(mocks.switchSite).not.toHaveBeenCalled()
    expect(screen.queryByText('Standort wechseln?')).not.toBeInTheDocument()
  })

  it('resolves a pasted label text at once without starting the camera', async () => {
    mockCamera('granted')
    mocks.resolve.mockResolvedValue({ id: SET_ID, siteId: 'site-a', siteName: 'Wien' })
    renderSheet(vi.fn(), SET_ID)

    await waitFor(() => expect(screen.getByTestId('path')).toHaveTextContent(SET_ID))
    expect(navigator.mediaDevices.getUserMedia).not.toHaveBeenCalled()
  })
})
