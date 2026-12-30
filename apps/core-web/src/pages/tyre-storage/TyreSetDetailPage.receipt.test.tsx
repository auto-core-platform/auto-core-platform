import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FixtureRole } from '@/access/role-permissions'
import { accessForRole } from '@/access/test-access'
import type { TyreSet } from '@/api/tyre-storage'
import { useCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import { i18n } from '@/lib/i18n'
import { registerGermanUiForTests } from '@/test/german-ui'
import dePdf from '../../../../../locales/de/pdf.json'
import TyreSetDetailPage from './TyreSetDetailPage'

const state = vi.hoisted(() => ({ role: 'ADMIN' as FixtureRole, flag: true, tyreSet: {} as TyreSet }))
const api = vi.hoisted(() => ({
  requestTyreReceipt: vi.fn(),
  uploadTyreReceiptSignature: vi.fn(),
  downloadTyreReceiptPdf: vi.fn(),
}))
const download = vi.hoisted(() => vi.fn())
const toasts = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn() }))

vi.mock('@/api/tyre-storage-customer-informed', () => ({ useMarkCustomerInformed: () => ({ mutate: vi.fn(), isPending: false }) }))
vi.mock('@/lib/download', () => ({ triggerBlobDownload: download }))
vi.mock('sonner', () => ({ toast: toasts }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(state.role) }))
vi.mock('@/api/sites', () => ({ useMySites: () => ({ data: [] }) }))
vi.mock('@/api/tyre-receipt', () => api)
vi.mock('@/api/tyre-disposal', () => ({
  useTyreDisposal: () => ({ data: undefined, isError: false, refetch: vi.fn() }),
}))
vi.mock('@/api/tyre-storage', () => ({
  useTyreSet: () => ({ data: state.tyreSet, isLoading: false, isError: false, refetch: vi.fn() }),
  useTyreSetAction: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useCreateTyreSet: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useTyreSetsByVehicle: () => ({ data: { data: [] } }),
  useTyreStorageSettings: () => ({ data: undefined }),
  tyreStorageKeys: { all: ['tyre-sets'] },
  useUpdateTyreSet: () => ({ mutateAsync: vi.fn(), isPending: false }),
}))
vi.mock('@/features/tyre-storage/receipt/use-tyre-receipt-enabled', () => ({ useTyreReceiptEnabled: () => state.flag }))
vi.mock('@/features/tyre-qr/use-tyre-qr-scan-enabled', () => ({ useTyreQrScanEnabled: () => false }))
vi.mock('@/api/tyre-measurements', () => ({ useTyreSetMediaList: () => ({ data: undefined }) }))
vi.mock('@/api/locations', () => ({ useLocations: () => ({ data: [] }) }))
// jsdom has no canvas: the stub keeps the pad's contract (legal text, name field, PNG blob).
vi.mock('@/features/workshop/check-in/CheckInSignaturePad', () => ({
  CheckInSignaturePad: (props: {
    intro?: React.ReactNode
    signedByName: string
    onSignedByNameChange: (value: string) => void
    padRef: { current: unknown }
  }) => {
    props.padRef.current = { hasInk: () => true, clear: () => undefined, toPngBlob: async () => new Blob(['png'], { type: 'image/png' }) }
    return (
      <section>
        <div data-testid="ack">{props.intro}</div>
        <input aria-label="Name" value={props.signedByName} onChange={(event) => props.onSignedByNameChange(event.target.value)} />
      </section>
    )
  },
}))

registerGermanUiForTests()
const open = vi.fn()
beforeEach(() => {
  Object.values(api).forEach((mock) => mock.mockReset())
  toasts.error.mockReset()
  download.mockReset()
  toasts.success.mockReset()
  open.mockReset().mockReturnValue({})
  vi.stubGlobal('open', open)
  window.URL.createObjectURL = vi.fn(() => 'blob:receipt')
  window.URL.revokeObjectURL = vi.fn()
  api.downloadTyreReceiptPdf.mockResolvedValue(new Blob(['%PDF'], { type: 'application/pdf' }))
  state.role = 'ADMIN'
  state.flag = true
  state.tyreSet = {
    id: 'set-1', number: 'TS-000042', customerId: 'c-1', vehicleId: 'v-1', siteId: 's-1', locationId: 'rack-1', label: 'Winter',
    season: 'WINTER', tyreCount: 4, rimType: 'NONE', status: 'IN_STORAGE', dotCodes: [],
    events: [
      { id: 'ev-in', eventType: 'CHECK_IN', occurredAt: '2026-11-01T08:00:00.000Z' },
      { id: 'ev-out', eventType: 'CHECK_OUT', occurredAt: '2026-11-02T08:00:00.000Z' },
    ],
  } as TyreSet
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

function renderPage(probe?: React.ReactNode) {
  return render(
    <MemoryRouter initialEntries={['/workshop/tyre-storage/set-1']}>
      <Routes><Route path="/workshop/tyre-storage/:id" element={<><TyreSetDetailPage />{probe}</>} /></Routes>
    </MemoryRouter>,
  )
}

const ready = { eventId: 'ev-in', receiptNo: 'R-1', status: 'READY', sha256: 'x', generatedAt: null, legalVersion: 'v1.0', signed: false }
const card = () => within(screen.getByTestId('tyre-receipt-card'))

async function openSheet() {
  fireEvent.click(await screen.findByTestId('tyre-receipt-card-sign'))
  return screen.findByTestId('tyre-receipt-sheet')
}

describe('Einlagerungsschein on the set page', () => {
  it('shows Unterschreiben and Drucken after Einlagern with the flag on, none on CHECK_OUT', async () => {
    renderPage()
    expect(await card().findByRole('button', { name: 'Unterschreiben' })).toBeVisible()
    expect(card().getByRole('button', { name: 'Drucken / PDF' })).toBeVisible()
    expect(screen.queryByTestId('tyre-receipt-event-ev-in-print')).not.toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: 'Drucken / PDF' })).toHaveLength(1)
    expect(screen.queryByTestId('tyre-receipt-event-ev-out-print')).not.toBeInTheDocument()
    expect(screen.queryByTestId('tyre-receipt-event-ev-out-actions')).not.toBeInTheDocument()
  })

  it('shows no receipt actions with the flag off', async () => {
    state.flag = false
    renderPage()
    await screen.findByRole('heading', { name: 'Winter' })
    expect(screen.queryByTestId('tyre-receipt-card')).not.toBeInTheDocument()
    expect(screen.queryByTestId('tyre-receipt-event-ev-in-print')).not.toBeInTheDocument()
  })

  it('sends name and PNG only, then generates and opens the PDF when ready', async () => {
    api.uploadTyreReceiptSignature.mockResolvedValue({ eventId: 'ev-in', signed: true })
    api.requestTyreReceipt.mockResolvedValueOnce({ ...ready, status: 'PENDING', sha256: null }).mockResolvedValue({ ...ready, signed: true })
    renderPage()
    const sheet = await openSheet()
    fireEvent.change(within(sheet).getByLabelText('Name'), { target: { value: 'Max Muster' } })
    fireEvent.click(within(sheet).getByTestId('tyre-receipt-sign-save'))
    await waitFor(() => expect(api.uploadTyreReceiptSignature).toHaveBeenCalledOnce())
    const [setId, eventId, payload] = api.uploadTyreReceiptSignature.mock.calls[0]
    expect([setId, eventId]).toEqual(['set-1', 'ev-in'])
    expect(Object.keys(payload).sort()).toEqual(['png', 'signerName'])
    expect(payload.signerName).toBe('Max Muster')
    expect(payload.png.type).toBe('image/png')
    await waitFor(() => expect(screen.queryByTestId('tyre-receipt-sheet')).not.toBeInTheDocument())
    expect(toasts.success).toHaveBeenCalledWith('Unterschrift gespeichert')

    fireEvent.click(card().getByRole('button', { name: 'Drucken / PDF' }))
    await waitFor(() => expect(open).toHaveBeenCalledOnce(), { timeout: 4000 })
    expect(api.requestTyreReceipt).toHaveBeenCalledTimes(2)
    expect(api.downloadTyreReceiptPdf).toHaveBeenCalledWith('set-1', 'ev-in')
  })

  it('requires a name and a signature before anything is sent', async () => {
    renderPage()
    const sheet = await openSheet()
    fireEvent.click(within(sheet).getByTestId('tyre-receipt-sign-save'))
    expect(await within(sheet).findByRole('alert')).toHaveTextContent('Name eingeben')
    expect(api.uploadTyreReceiptSignature).not.toHaveBeenCalled()
  })

  it('shows the acknowledgement text from the i18n bundle, not from code', async () => {
    renderPage()
    const sheet = await openSheet()
    expect(within(sheet).getByTestId('ack')).toHaveTextContent(dePdf.tyreReceipt.l4Acknowledgement)
    cleanup()
    i18n.addResourceBundle('de', 'pdf', { tyreReceipt: { l4Acknowledgement: 'Text v9.9 — Testfassung' } }, true, true)
    try {
      renderPage()
      expect(within(await openSheet()).getByTestId('ack')).toHaveTextContent('Text v9.9 — Testfassung')
    } finally {
      i18n.addResourceBundle('de', 'pdf', { tyreReceipt: { l4Acknowledgement: dePdf.tyreReceipt.l4Acknowledgement } }, true, true)
    }
  })

  it('offers Erneut erzeugen when generating fails and keeps the set eingelagert', async () => {
    api.requestTyreReceipt.mockRejectedValueOnce(new Error('boom')).mockResolvedValue(ready)
    renderPage()
    fireEvent.click(await card().findByRole('button', { name: 'Drucken / PDF' }))
    const retry = await card().findByRole('button', { name: 'Erneut erzeugen' })
    expect(screen.getByRole('heading', { name: 'Winter' })).toBeVisible()
    fireEvent.click(retry)
    await waitFor(() => expect(open).toHaveBeenCalledOnce())
  })

  it('hides Unterschreiben once the receipt is frozen and reprint opens the same file', async () => {
    api.requestTyreReceipt.mockResolvedValue(ready)
    renderPage()
    fireEvent.click(await card().findByRole('button', { name: 'Drucken / PDF' }))
    await waitFor(() => expect(open).toHaveBeenCalledOnce())
    expect(screen.queryByTestId('tyre-receipt-card-sign')).not.toBeInTheDocument()
    fireEvent.click(card().getByRole('button', { name: 'Drucken / PDF' }))
    await waitFor(() => expect(open).toHaveBeenCalledTimes(2))
    expect(api.downloadTyreReceiptPdf.mock.calls).toEqual([['set-1', 'ev-in'], ['set-1', 'ev-in']])
  })

  it('answers 409 TYRE_RECEIPT_FROZEN with a short toast and hides the sign action', async () => {
    api.uploadTyreReceiptSignature.mockRejectedValue(Object.assign(new Error('frozen'), { status: 409, data: { code: 'TYRE_RECEIPT_FROZEN' } }))
    renderPage()
    const sheet = await openSheet()
    fireEvent.change(within(sheet).getByLabelText('Name'), { target: { value: 'Max' } })
    fireEvent.click(within(sheet).getByTestId('tyre-receipt-sign-save'))
    await waitFor(() => expect(toasts.error).toHaveBeenCalledWith('Schein bereits erstellt'))
    expect(screen.queryByTestId('tyre-receipt-card-sign')).not.toBeInTheDocument()
  })

  it('disables the action with an info hint on 409 TYRE_RECEIPT_LEGAL_TEXT_MISSING', async () => {
    api.requestTyreReceipt.mockRejectedValue(Object.assign(new Error('missing'), { status: 409, data: { code: 'TYRE_RECEIPT_LEGAL_TEXT_MISSING' } }))
    renderPage()
    fireEvent.click(await card().findByRole('button', { name: 'Drucken / PDF' }))
    expect(await screen.findByTestId('tyre-receipt-card-legal-missing')).toBeVisible()
    expect(card().getByRole('button', { name: 'Drucken / PDF' })).toBeDisabled()
  })

  it('offers TECH no receipt at all: the download is 403 for TECH (AUT-2493)', async () => {
    state.role = 'TECH'
    renderPage()
    await screen.findByRole('heading', { name: 'Winter' })
    expect(screen.queryByRole('button', { name: 'Drucken / PDF' })).not.toBeInTheDocument()
    expect(screen.queryByTestId('tyre-receipt-card-sign')).not.toBeInTheDocument()
    expect(api.requestTyreReceipt).not.toHaveBeenCalled()
  })

  it('does not also download when the PDF tab opened, and detaches the opener', async () => {
    const tab = { opener: 'parent' as unknown }
    open.mockReturnValue(tab)
    api.requestTyreReceipt.mockResolvedValue(ready)
    renderPage()
    fireEvent.click(await card().findByRole('button', { name: 'Drucken / PDF' }))
    await waitFor(() => expect(open).toHaveBeenCalledOnce())
    expect(tab.opener).toBeNull()
    expect(download).not.toHaveBeenCalled()
  })

  it('falls back to a download when the PDF tab is blocked', async () => {
    open.mockReturnValue(null)
    api.requestTyreReceipt.mockResolvedValue(ready)
    renderPage()
    fireEvent.click(await card().findByRole('button', { name: 'Drucken / PDF' }))
    await waitFor(() => expect(download).toHaveBeenCalledWith(expect.any(Blob), 'einlagerungsschein-ev-in.pdf'))
  })

  it('starts the same flow from Cmd+K and sends no email or share request', async () => {
    api.requestTyreReceipt.mockResolvedValue(ready)
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
    function Palette() {
      const items = useCurrentRecordActions({ entity: 'tyre_set', id: 'set-1' })
      return <>{items.map((item) => <button key={item.id} type="button" data-palette-id={item.id} onClick={item.onSelect}>{item.label}</button>)}</>
    }
    renderPage(<Palette />)
    fireEvent.click(await screen.findByRole('button', { name: 'Einlagerungsschein unterschreiben' }))
    expect(await screen.findByTestId('tyre-receipt-sheet')).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: 'Abbrechen' }))
    await waitFor(() => expect(screen.queryByTestId('tyre-receipt-sheet')).not.toBeInTheDocument())
    fireEvent.click(screen.getByRole('button', { name: 'Einlagerungsschein drucken' }))
    await waitFor(() => expect(open).toHaveBeenCalledWith('blob:receipt', '_blank'))
    expect(api.requestTyreReceipt).toHaveBeenCalledWith('set-1', 'ev-in')
    expect(fetchSpy).not.toHaveBeenCalled()
  })
})
