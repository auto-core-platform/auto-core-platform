import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'

import { accessForRole } from '@/access/test-access'
import type { FixtureRole } from '@/access/role-permissions'
import { fetchWithAuth } from '@/api/client'
import { useCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import { ensureNamespaceLoaded, i18n } from '@/lib/i18n'
import { OrderDocumentsCard } from './OrderDocumentsCard'

vi.mock('@/api/client', () => ({ fetchWithAuth: vi.fn() }))
const authState = vi.hoisted(() => ({ role: 'ADMIN' as string }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(authState.role as FixtureRole) }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const report = {
  id: 'doc-1',
  category: 'REPORT',
  fileName: 'gutachten.pdf',
  mimeType: 'application/pdf',
  sizeBytes: 10,
  uploadedAt: '2026-01-05T09:30:00.000Z',
  uploadedBy: 'Sabine Berater',
  deletedAt: null,
  deletedBy: null,
  workshopOrderId: 'wo-1' as string | null,
  workshopOrderNumber: 'WO-1' as string | null,
  previousHolder: false,
}
const removed = { ...report, id: 'doc-2', fileName: 'alt.pdf', deletedAt: '2026-01-06T10:00:00.000Z', deletedBy: 'Max Chef' }
const intakePhoto = { id: 'media-1', source: 'CHECK_IN', taskTitle: null, mimeType: 'image/jpeg', uploadedAt: '2026-01-05T08:00:00.000Z', uploadedBy: 'Tom Mechanik' }
const taskPhoto = { ...intakePhoto, id: 'media-2', source: 'TASK', taskTitle: 'Stoßfänger' }

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
let listed: { documents: unknown[]; photos: unknown[] }
let listStatus: number
const calls = () => vi.mocked(fetchWithAuth).mock.calls.map(([url, init]) => `${init?.method ?? 'GET'} ${String(url)}`)

function renderCard() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <OrderDocumentsCard order={{ id: 'wo-1', order_number: 'WO-1' } as never} />
    </QueryClientProvider>,
  )
}

const files = (...names: string[]) => names.map((name) => new File(['x'], name, { type: 'application/pdf' }))

beforeAll(async () => {
  await ensureNamespaceLoaded('workshop')
})

beforeEach(async () => {
  authState.role = 'ADMIN'
  listed = { documents: [], photos: [] }
  listStatus = 200
  await i18n.changeLanguage('de')
  vi.mocked(fetchWithAuth).mockReset()
  vi.mocked(fetchWithAuth).mockImplementation(async (_url, init) =>
    init?.method ? json({}) : listStatus === 200 ? json(listed) : json({ message: 'no' }, listStatus),
  )
})

afterEach(cleanup)

describe('OrderDocumentsCard (AUT-4038)', () => {
  it('shows the empty state with the internal marker', async () => {
    renderCard()
    await screen.findByText('Noch keine Dokumente')
    const card = screen.getByTestId('order-documents-card')
    expect(card.textContent).toContain('DokumenteIntern')
    expect(within(card).queryAllByRole('listitem')).toHaveLength(0)
  })

  it('shows the same card in English', async () => {
    await i18n.changeLanguage('en')
    await ensureNamespaceLoaded('workshop')
    renderCard()
    await screen.findByText('No documents yet')
    expect(screen.getByRole('button', { name: 'Add file' }).getAttribute('data-action-id')).toBe('orderDocument.add')
  })

  it('says that the list could not be loaded and loads it again', async () => {
    listStatus = 500
    renderCard()
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain('Dokumente nicht geladen')
    listStatus = 200
    fireEvent.click(within(alert).getByRole('button', { name: 'Erneut versuchen' }))
    expect(await screen.findByText('Noch keine Dokumente')).toBeTruthy()
  })

  it('shows kind, person and time of files, and the photos of intake and tasks', async () => {
    listed = { documents: [report], photos: [intakePhoto, taskPhoto] }
    renderCard()
    const row = await screen.findByTestId('order-document')
    expect(row.textContent).toContain('Sabine Berater · ')
    expect(row.textContent).toContain('05.01.2026')
    expect(within(row).getByRole('combobox', { name: 'Art: gutachten.pdf' }).textContent).toContain('Gutachten')
    const photos = screen.getAllByTestId('order-photo')
    expect(photos.map((photo) => photo.textContent)).toEqual([expect.stringContaining('Foto · Annahme'), expect.stringContaining('Foto · Stoßfänger')])
    expect(within(photos[0]).queryByRole('button', { name: 'Löschen' })).toBeNull()
  })

  it('reads the files of the vehicle and marks a previous holder, without changing them', async () => {
    listed = { documents: [{ ...report, workshopOrderId: null, workshopOrderNumber: null, previousHolder: true }], photos: [] }
    renderCard()
    const row = await screen.findByTestId('order-document')
    expect(row.textContent).toContain('Fahrzeugakte')
    expect(row.textContent).toContain('Vorbesitzer')
    expect(within(row).getByRole('button', { name: 'Herunterladen' })).toBeTruthy()
    expect(within(row).queryByRole('button', { name: 'Löschen' })).toBeNull()
    expect(within(row).queryByRole('combobox')).toBeNull()
    const palette = renderHook(() => useCurrentRecordActions({ entity: 'workshop_order', id: 'wo-1' }))
    await waitFor(() => expect(palette.result.current.find((action) => action.id === 'orderDocument.open')?.children).toHaveLength(1))
    expect(palette.result.current.map((action) => action.id)).not.toContain('orderDocument.delete')
  })

  it('uploads several chosen or dropped files one by one', async () => {
    renderCard()
    fireEvent.change(await screen.findByTestId('order-document-file-input'), { target: { files: files('a.pdf', 'b.pdf') } })
    await waitFor(() => expect(calls().filter((call) => call === 'POST /api/workshop/orders/wo-1/documents')).toHaveLength(2))
    fireEvent.drop(screen.getByTestId('order-document-drop-zone'), { dataTransfer: { files: files('c.pdf') } })
    await waitFor(() => expect(calls().filter((call) => call.startsWith('POST'))).toHaveLength(3))
  })

  it('offers the camera of the device', async () => {
    renderCard()
    const camera = await screen.findByTestId('order-document-camera-input')
    expect(camera.getAttribute('capture')).toBe('environment')
    expect(screen.getByRole('button', { name: 'Fotografieren' })).toBeTruthy()
  })

  it('keeps a failed file in the list with its reason and sends no file over 20 MB', async () => {
    vi.mocked(fetchWithAuth).mockImplementation(async (_url, init) =>
      init?.method ? json({ code: 'VEHICLE_DOCUMENT_TYPE_UNSUPPORTED', message: 'x' }, 415) : json(listed),
    )
    const big = new File(['x'], 'gross.pdf')
    Object.defineProperty(big, 'size', { value: 21 * 1024 * 1024 })
    renderCard()
    fireEvent.change(await screen.findByTestId('order-document-file-input'), { target: { files: [big, ...files('a.txt')] } })
    expect(await screen.findByText('gross.pdf: Größer als 20 MB')).toBeTruthy()
    expect(await screen.findByText(/a\.txt: Nur PDF-, JPEG-, PNG-, WebP- oder HEIC-Dateien/)).toBeTruthy()
    expect(calls().filter((call) => call.startsWith('POST'))).toHaveLength(1)
  })

  it('deletes a file and restores a deleted one, which shows who and when', async () => {
    listed = { documents: [report, removed], photos: [] }
    renderCard()
    const deleted = await screen.findByTestId('order-document-deleted')
    expect(deleted.textContent).toContain('Gelöscht: Max Chef · ')
    expect(deleted.textContent).toContain('06.01.2026')
    fireEvent.click(within(screen.getByTestId('order-document')).getByRole('button', { name: 'Löschen' }))
    fireEvent.click(within(deleted).getByRole('button', { name: 'Rückgängig' }))
    await waitFor(() => {
      expect(calls()).toContain('DELETE /api/workshop/orders/wo-1/documents/doc-1')
      expect(calls()).toContain('POST /api/workshop/orders/wo-1/documents/doc-2/restore')
    })
  })

  it('saves the kind that is chosen for a file', async () => {
    listed = { documents: [report], photos: [] }
    renderCard()
    fireEvent.click(await screen.findByRole('combobox', { name: 'Art: gutachten.pdf' }))
    fireEvent.click(await screen.findByRole('option', { name: 'Versicherung' }))
    await waitFor(() => expect(calls()).toContain('PATCH /api/workshop/orders/wo-1/documents/doc-1'))
    const patch = vi.mocked(fetchWithAuth).mock.calls.find(([, init]) => init?.method === 'PATCH')
    expect(JSON.parse(String(patch?.[1]?.body))).toEqual({ category: 'INSURANCE' })
  })

  it('offers download, delete and undo in Cmd+K, one entry per file', async () => {
    listed = { documents: [report, removed], photos: [intakePhoto] }
    renderCard()
    await screen.findByTestId('order-document')
    const palette = renderHook(() => useCurrentRecordActions({ entity: 'workshop_order', id: 'wo-1' }))
    const entry = (id: string) => palette.result.current.find((action) => action.id === id)
    await waitFor(() => expect(entry('orderDocument.open')?.children).toHaveLength(2))
    expect(entry('orderDocument.open')?.label).toBe('Datei herunterladen')
    expect(entry('orderDocument.delete')?.children?.map((child) => child.label)).toEqual(['gutachten.pdf'])
    expect(entry('orderDocument.restore')?.children?.map((child) => child.label)).toEqual(['alt.pdf'])

    act(() => {
      for (const child of entry('orderDocument.open')?.children ?? []) child.onSelect?.()
      entry('orderDocument.delete')?.children?.[0].onSelect?.()
      entry('orderDocument.restore')?.children?.[0].onSelect?.()
    })
    await waitFor(() => {
      expect(calls()).toContain('GET /api/workshop/orders/wo-1/documents/doc-1/content')
      expect(calls()).toContain('GET /api/workshop/orders/wo-1/photos/media-1/content')
      expect(calls()).toContain('DELETE /api/workshop/orders/wo-1/documents/doc-1')
      expect(calls()).toContain('POST /api/workshop/orders/wo-1/documents/doc-2/restore')
    })
  })

  it('offers accounting only the download in Cmd+K', async () => {
    authState.role = 'ACCOUNTING'
    listed = { documents: [report, removed], photos: [] }
    renderCard()
    await screen.findByTestId('order-document')
    const palette = renderHook(() => useCurrentRecordActions({ entity: 'workshop_order', id: 'wo-1' }))
    await waitFor(() => expect(palette.result.current.map((action) => action.id)).toEqual(['orderDocument.open']))
  })

  it('says why a delete failed', async () => {
    listed = { documents: [report], photos: [] }
    vi.mocked(fetchWithAuth).mockImplementation(async (_url, init) =>
      init?.method ? json({ code: 'VEHICLE_DOCUMENT_NOT_FOUND', message: 'x' }, 404) : json(listed),
    )
    renderCard()
    fireEvent.click(within(await screen.findByTestId('order-document')).getByRole('button', { name: 'Löschen' }))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('nicht gefunden')))
  })

  it('lets accounting read and download, without any change', async () => {
    authState.role = 'ACCOUNTING'
    listed = { documents: [report], photos: [] }
    renderCard()
    const row = await screen.findByTestId('order-document')
    expect(within(row).getByRole('button', { name: 'Herunterladen' })).toBeTruthy()
    expect(within(row).queryByRole('button', { name: 'Löschen' })).toBeNull()
    expect(within(row).queryByRole('combobox')).toBeNull()
    expect(screen.queryByTestId('order-document-drop-zone')).toBeNull()
  })

  it('shows nothing to the mechanic and asks for nothing', () => {
    authState.role = 'TECH'
    renderCard()
    expect(screen.queryByTestId('order-documents-card')).toBeNull()
    expect(calls()).toEqual([])
  })
})
