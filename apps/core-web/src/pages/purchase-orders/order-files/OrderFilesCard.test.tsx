import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import * as orderFileApi from '@/api/order-files'
import type { OrderFileGroup, OrderFiles } from '@/api/order-files'
import type { PurchaseOrder } from '@/api/types'
import { orderFilePaletteActions } from '@/features/actions/order-file-actions'
import { triggerBlobDownload } from '@/lib/download'
import { changeUiLanguage } from '@/lib/i18n'
import { OrderFilesCard } from './OrderFilesCard'

const accessRole = vi.hoisted(() => ({ role: 'ADMIN' as 'ADMIN' | 'TECH' }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(accessRole.role) }))
vi.mock('@/api/order-files')
vi.mock('@/lib/download', () => ({ triggerBlobDownload: vi.fn() }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const po = { id: 'po-1', status: 'DRAFT', vendor_id: 'vendor-1' } as PurchaseOrder

const group = (overrides: Partial<OrderFileGroup> = {}): OrderFileGroup => ({
  settingId: 'set-1',
  method: 'FILE',
  brandNames: ['Marke A'],
  formatName: 'CSV Teile',
  portalUrl: 'https://portal.example.com/order',
  lines: [
    { lineNumber: 1, partNumber: '000123', quantity: '2', description: 'Ölfilter' },
    { lineNumber: 2, partNumber: 'A-9', quantity: '1', description: 'Dichtung' },
  ],
  issues: [],
  downloadCount: 0,
  needsDownload: true,
  alreadyOrdered: false,
  uploadedAt: null,
  portalOrderNumber: null,
  changed: false,
  ...overrides,
})

const overview = (overrides: Partial<OrderFiles> = {}): OrderFiles => ({
  perFile: true,
  orderType: null,
  orderTypes: [],
  backOrderAllowed: true,
  asksBackOrder: false,
  missingBrands: [],
  notAtSupplier: false,
  files: [group()],
  ...overrides,
})

describe('OrderFilesCard (AUT-4579)', () => {
  const download = vi.fn()
  const confirm = vi.fn()
  const setOrderType = vi.fn()
  const writeText = vi.fn()
  const fresh = vi.fn()

  beforeEach(() => {
    accessRole.role = 'ADMIN'
    download.mockResolvedValue({ blob: new Blob(['x']), fileName: 'order.csv' })
    confirm.mockResolvedValue({})
    writeText.mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    vi.mocked(orderFileApi.useFreshOrderFiles).mockReturnValue(fresh)
    fresh.mockResolvedValue(overview())
    vi.mocked(orderFileApi.useDownloadOrderFile).mockReturnValue({ mutateAsync: download } as never)
    vi.mocked(orderFileApi.useConfirmOrderUpload).mockReturnValue({ mutateAsync: confirm, isPending: false } as never)
    vi.mocked(orderFileApi.useSetOrderType).mockReturnValue({ mutate: setOrderType, isPending: false } as never)
  })
  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
  })

  const show = (data: OrderFiles | undefined, beforeAction = () => undefined) => {
    vi.mocked(orderFileApi.useOrderFiles).mockReturnValue({ data } as never)
    return render(
      <MemoryRouter>
        <OrderFilesCard po={po} beforeAction={beforeAction} />
      </MemoryRouter>,
    )
  }
  const button = (name: RegExp | string) => screen.getByRole('button', { name }) as HTMLButtonElement

  it('WHEN the supplier orders by e-mail THEN there is no order file card', () => {
    show(overview({ perFile: false, files: [] }))
    expect(screen.queryByTestId('po-order-files')).toBeNull()
  })

  it('WHEN a brand has no setting and there is no default THEN the page names the missing setting and links to it', () => {
    show(overview({ perFile: false, files: [], missingBrands: ['Marke B'] }))
    expect(screen.getByRole('alert')).toHaveTextContent('Einstellung fehlt: Marke B oder Standard')
    expect(screen.getByRole('link', { name: 'Bestellweg einrichten' })).toHaveAttribute('href', '/vendors/vendor-1?tab=ordering')
  })

  it('WHEN no file was downloaded THEN confirming is disabled and says why', () => {
    show(overview())
    expect(button('Als hochgeladen melden').disabled).toBe(true)
    expect(screen.getByText('Zuerst die Datei herunterladen')).toBeInTheDocument()
  })

  it('WHEN the file is downloaded THEN the upload is only marked after the yes answer, with the portal number', async () => {
    show(overview())
    await act(async () => fireEvent.click(button('Bestelldatei herunterladen')))
    expect(download).toHaveBeenCalledWith({ settingId: 'set-1', acknowledgeRepeat: false })
    expect(triggerBlobDownload).toHaveBeenCalledWith(expect.any(Blob), 'order.csv')
    expect(confirm).not.toHaveBeenCalled()

    const dialog = screen.getByRole('dialog', { name: 'Im Portal hochgeladen?' })
    fireEvent.change(within(dialog).getByLabelText(/Bestellnummer im Portal/), { target: { value: ' P-77 ' } })
    await act(async () => fireEvent.click(within(dialog).getByRole('button', { name: 'Ja' })))
    expect(confirm).toHaveBeenCalledWith({ settingId: 'set-1', portalOrderNumber: 'P-77' })
  })

  it('WHEN the answer is not yet THEN nothing is confirmed', async () => {
    show(overview())
    await act(async () => fireEvent.click(button('Bestelldatei herunterladen')))
    fireEvent.click(screen.getByRole('button', { name: 'Noch nicht' }))
    expect(confirm).not.toHaveBeenCalled()
  })

  it('WHEN a pending quantity edit cannot be saved THEN no file is built', async () => {
    show(overview(), () => Promise.resolve(false) as never)
    await act(async () => fireEvent.click(button('Bestelldatei herunterladen')))
    expect(download).not.toHaveBeenCalled()
  })

  it('WHEN the file was downloaded before THEN a warning comes first and the repeat is acknowledged', async () => {
    show(overview({ files: [group({ downloadCount: 1, needsDownload: false })] }))
    fireEvent.click(button('Bestelldatei herunterladen'))
    expect(screen.getByRole('alertdialog')).toHaveTextContent('doppelt')
    expect(download).not.toHaveBeenCalled()
    await act(async () => fireEvent.click(button('Erneut herunterladen')))
    expect(download).toHaveBeenCalledWith({ settingId: 'set-1', acknowledgeRepeat: true })
  })

  it('WHEN a line has no part number THEN the lines are listed and the download is disabled with a reason', () => {
    show(overview({ files: [group({ issues: [{ line: 2, field: 'partNumber', code: 'MISSING_PART_NUMBER' }] })] }))
    expect(screen.getByTestId('po-order-file-issues')).toHaveTextContent('Zeile 2')
    expect(button('Bestelldatei herunterladen').disabled).toBe(true)
    expect(screen.getByText('Positionen passen nicht zum Format')).toBeInTheDocument()
  })

  it('WHEN part numbers are copied THEN they are tab-separated with leading zeros kept', async () => {
    show(overview())
    await act(async () => fireEvent.click(button('Teilenummern und Mengen kopieren')))
    expect(writeText).toHaveBeenCalledWith('000123\t2\nA-9\t1')
  })

  it('WHEN a quantity edit is pending THEN copy saves it first and copies the new quantity', async () => {
    const saved = vi.fn(() => Promise.resolve(true))
    fresh.mockResolvedValue(overview({ files: [group({ lines: [{ lineNumber: 1, partNumber: '000123', quantity: '5', description: 'Ölfilter' }] })] }))
    show(overview(), saved as never)
    await act(async () => fireEvent.click(button('Teilenummern und Mengen kopieren')))
    expect(saved).toHaveBeenCalled()
    expect(writeText).toHaveBeenCalledWith('000123\t5')
  })

  it('WHEN the pending edit cannot be saved THEN nothing is copied', async () => {
    show(overview(), () => Promise.resolve(false) as never)
    await act(async () => fireEvent.click(button('Teilenummern und Mengen kopieren')))
    expect(writeText).not.toHaveBeenCalled()
  })

  it('WHEN the format has a signal file THEN an empty file of that name is downloaded too', async () => {
    download.mockResolvedValue({ blob: new Blob(['x']), fileName: 'order.csv', signalFile: 'order.ok' })
    show(overview())
    await act(async () => fireEvent.click(button('Bestelldatei herunterladen')))
    expect(triggerBlobDownload).toHaveBeenCalledWith(expect.objectContaining({ size: 0 }), 'order.ok')
  })

  it('WHEN lines were ordered before THEN downloading warns first', () => {
    show(overview({ files: [group({ alreadyOrdered: true })] }))
    fireEvent.click(button('Bestelldatei herunterladen'))
    expect(screen.getByRole('alertdialog')).toHaveTextContent('doppelt')
  })

  it('WHEN a file names the back order THEN it can be switched off for the order', () => {
    show(overview({ asksBackOrder: true }))
    fireEvent.click(screen.getByLabelText('Rückstand erlaubt'))
    expect(setOrderType).toHaveBeenCalledWith({ backOrderAllowed: false }, expect.any(Object))
  })

  it('WHEN the setting has a portal address THEN it opens in a new tab without referrer', () => {
    show(overview())
    const link = screen.getByRole('link', { name: /Portal öffnen/ })
    expect(link).toHaveAttribute('href', 'https://portal.example.com/order')
    expect(link).toHaveAttribute('rel', 'noopener noreferrer')
  })

  it('WHEN lines changed after the upload THEN the order says it is not yet at the supplier', () => {
    show(overview({ notAtSupplier: true, files: [group({ downloadCount: 1, needsDownload: false, uploadedAt: new Date().toISOString(), changed: true })] }))
    expect(screen.getByRole('alert')).toHaveTextContent('Änderung noch nicht beim Lieferanten')
  })

  it('WHEN a file is uploaded THEN its portal number shows and it is not asked again', () => {
    show(overview({ files: [group({ downloadCount: 1, needsDownload: false, uploadedAt: new Date().toISOString(), portalOrderNumber: 'P-77' })] }))
    expect(screen.getByTestId('po-order-file')).toHaveTextContent('P-77')
    expect(screen.queryByRole('button', { name: 'Als hochgeladen melden' })).toBeNull()
  })

  it('WHEN order types exist THEN choosing one saves it for the order', () => {
    show(overview({ orderTypes: ['Eil', 'Lager'] }))
    fireEvent.change(screen.getByLabelText('Bestellart'), { target: { value: 'Eil' } })
    expect(setOrderType).toHaveBeenCalledWith({ orderType: 'Eil' }, expect.any(Object))
  })

  it('WHEN the role may not send orders THEN no file actions are offered', () => {
    accessRole.role = 'TECH'
    show(overview())
    expect(screen.queryByRole('button', { name: 'Bestelldatei herunterladen' })).toBeNull()
    expect(screen.queryByRole('link', { name: /Portal öffnen/ })).toBeNull()
  })

  it('WHEN the order is open THEN Cmd+K gets the same file actions', () => {
    const view = show(overview())
    expect(orderFilePaletteActions('po-1').map((action) => action.paletteLabel)).toContain('Bestelldatei herunterladen: Marke A')
    view.unmount()
    expect(orderFilePaletteActions('po-1')).toEqual([])
  })

  it('WHEN the UI is English THEN the card is English', async () => {
    await changeUiLanguage('en')
    show(overview())
    await waitFor(() => expect(button('Download order file')).toBeInTheDocument())
  })
})
