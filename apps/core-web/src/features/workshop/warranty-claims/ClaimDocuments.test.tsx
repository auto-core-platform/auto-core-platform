import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { accessForRole } from '@/access/test-access'
import { fetchWithAuth } from '@/api/client'
import type { ClaimDocument } from '@/api/warranty-claim-documents'
import type { OrderPhoto } from '@/api/workshop/order-files'
import type { WarrantyClaimStatus } from '@/api/types'
import { triggerBlobDownload } from '@/lib/download'
import { ClaimDocuments } from './ClaimDocuments'
import { claimFixture, jsonResponse } from './claim-fixtures.testUtils'

vi.mock('@/api/client', () => ({ fetchWithAuth: vi.fn() }))
vi.mock('@/lib/download', () => ({ triggerBlobDownload: vi.fn() }))
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn(), message: vi.fn() } }))

const fetchMock = vi.mocked(fetchWithAuth)
const DOCUMENTS = '/api/workshop/orders/order-1/warranty-claims/claim-1/documents'

const file = (patch: Partial<ClaimDocument> = {}): ClaimDocument => ({
  id: 'doc-1',
  fileName: 'Protokoll.pdf',
  mimeType: 'application/pdf',
  sizeBytes: 100,
  uploadedAt: '2026-05-10T10:00:00.000Z',
  uploadedBy: 'Sam Berater',
  sourceMediaId: null,
  removable: true,
  ...patch,
})

const photo: OrderPhoto = {
  id: 'photo-1',
  source: 'TASK',
  taskTitle: 'Kupplung',
  workshopOrderId: 'order-1',
  workshopOrderNumber: 'WO-1',
  mimeType: 'image/jpeg',
  uploadedAt: '2026-05-09T10:00:00.000Z',
  uploadedBy: 'Max',
}

let files: ClaimDocument[]
let photos: OrderPhoto[]
let failWith: Response | null

const calls = (method: string) =>
  fetchMock.mock.calls.filter(([, init]) => (init?.method ?? 'GET') === method).map(([url]) => String(url))

beforeEach(() => {
  files = []
  photos = [photo]
  failWith = null
  fetchMock.mockReset()
  vi.mocked(triggerBlobDownload).mockClear()
  fetchMock.mockImplementation(async (input, init) => {
    const url = String(input)
    const method = init?.method ?? 'GET'
    if (method !== 'GET' && failWith) return failWith.clone()
    if (method === 'POST') {
      files = [...files, url.endsWith('/photos') ? file({ id: 'doc-photo', fileName: 'Foto.jpg', sourceMediaId: 'photo-1' }) : file({ id: 'doc-new' })]
      return jsonResponse(files.at(-1), 201)
    }
    if (method === 'DELETE') {
      files = files.filter((entry) => !url.endsWith(entry.id))
      return new Response(null, { status: 204 })
    }
    if (url === DOCUMENTS) return jsonResponse({ data: files })
    if (url.endsWith('/orders/order-1/documents')) return jsonResponse({ documents: [], photos })
    return new Response('bytes', { status: 200 })
  })
})

afterEach(cleanup)

function section(client: QueryClient, status: WarrantyClaimStatus, role: 'SALES' | 'TECH' = 'SALES') {
  return (
    <QueryClientProvider client={client}>
      <ClaimDocuments
        orderId="order-1"
        orderNumber="WO-1"
        claim={{ ...claimFixture(), id: 'claim-1', status }}
        access={accessForRole(role)}
      />
    </QueryClientProvider>
  )
}

function renderSection(status: WarrantyClaimStatus = 'DRAFT', role: 'SALES' | 'TECH' = 'SALES') {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 300_000 }, mutations: { retry: false } },
  })
  return { client, ...render(section(client, status, role)) }
}

const photoBox = () => screen.findByRole('checkbox', { name: /Kupplung/ })

describe('ClaimDocuments', () => {
  it('ticks an order photo into the claim and out again', async () => {
    renderSection()
    const box = await photoBox()
    expect(box).not.toBeChecked()

    fireEvent.click(box)
    await waitFor(() => expect(box).toBeChecked())
    expect(await screen.findByText('Foto.jpg')).toBeInTheDocument()
    expect(calls('POST')).toEqual([`${DOCUMENTS}/photos`])

    await waitFor(() => expect(box).toBeEnabled())
    fireEvent.click(box)
    await waitFor(() => expect(box).not.toBeChecked())
    expect(calls('DELETE')).toEqual([`${DOCUMENTS}/doc-photo`])
  })

  it('uploads a chosen file and refuses one over 20 MB without sending it', async () => {
    renderSection()
    await screen.findByText('Noch keine Unterlagen')
    const input = screen.getByTestId('claim-document-file-input')
    const big = new File(['x'], 'gross.pdf', { type: 'application/pdf' })
    Object.defineProperty(big, 'size', { value: 20 * 1024 * 1024 + 1 })

    fireEvent.change(input, { target: { files: [big, new File(['%PDF'], 'antwort.pdf', { type: 'application/pdf' })] } })

    expect(await screen.findByText('Protokoll.pdf')).toBeInTheDocument()
    expect(screen.getByText(/gross\.pdf: Größer als 20 MB/)).toBeInTheDocument()
    expect(calls('POST')).toEqual([DOCUMENTS])
  })

  it('shows the reason with the code text when the API refuses an upload', async () => {
    failWith = jsonResponse({ code: 'VEHICLE_DOCUMENT_TYPE_UNSUPPORTED', message: 'server text' }, 415)
    renderSection()
    await screen.findByText('Noch keine Unterlagen')

    fireEvent.change(screen.getByTestId('claim-document-file-input'), { target: { files: [new File(['x'], 'x.pdf', { type: 'application/pdf' })] } })

    expect(await screen.findByText(/x\.pdf: Nur PDF-, JPEG-, PNG-, WebP- oder HEIC-Dateien/)).toBeInTheDocument()
    // The toast outlives the section, so a failure is not lost when the claim is submitted or switched.
    expect(toast.error).toHaveBeenCalledWith(expect.stringMatching(/^x\.pdf: /))
  })

  it('downloads all files as one ZIP and single files by name', async () => {
    files = [file()]
    renderSection()

    fireEvent.click(await screen.findByRole('button', { name: 'Alles herunterladen' }))
    await waitFor(() => expect(triggerBlobDownload).toHaveBeenCalledWith(expect.anything(), 'WO-1-Unterlagen.zip'))
    const row = screen.getByTestId('claim-document')
    fireEvent.click(within(row).getByRole('button', { name: 'Herunterladen' }))

    await waitFor(() => expect(triggerBlobDownload).toHaveBeenCalledWith(expect.anything(), 'Protokoll.pdf'))
    expect(calls('GET')).toEqual(expect.arrayContaining([`${DOCUMENTS}/archive`, `${DOCUMENTS}/doc-1/content`]))
    // No time limit: a large archive on a slow line takes longer than a read.
    for (const url of [`${DOCUMENTS}/archive`, `${DOCUMENTS}/doc-1/content`]) {
      expect(fetchMock).toHaveBeenCalledWith(url, { timeoutMs: null })
    }
  })

  it('deletes a file only after the confirmation', async () => {
    files = [file()]
    renderSection()

    fireEvent.click(within(await screen.findByTestId('claim-document')).getByRole('button', { name: 'Löschen' }))
    expect(calls('DELETE')).toEqual([])
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Löschen' }))

    await screen.findByText('Noch keine Unterlagen')
    expect(calls('DELETE')).toEqual([`${DOCUMENTS}/doc-1`])
  })

  it('keeps submitted files and still takes new ones after submission', async () => {
    files = [file({ removable: false, sourceMediaId: 'photo-1' })]
    renderSection('SUBMITTED_EXTERNALLY')

    const row = await screen.findByTestId('claim-document')
    expect(within(row).getByText('Eingereicht')).toBeInTheDocument()
    expect(within(row).queryByRole('button', { name: 'Löschen' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Datei hinzufügen' })).toBeInTheDocument()
    expect(await photoBox()).toBeDisabled()
  })

  it('reads the files again when the claim is submitted', async () => {
    files = [file()]
    const { rerender, client } = renderSection()
    await screen.findByRole('button', { name: 'Löschen' })

    files = [file({ removable: false })]
    rerender(section(client, 'SUBMITTED_EXTERNALLY'))

    expect(await screen.findByText('Eingereicht')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Löschen' })).not.toBeInTheDocument()
  })

  it('only lists and downloads on a closed claim', async () => {
    files = [file({ removable: false })]
    renderSection('CLOSED')

    await screen.findByTestId('claim-document')
    expect(screen.queryByRole('button', { name: 'Datei hinzufügen' })).not.toBeInTheDocument()
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
    expect(screen.queryByText('Eingereicht')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Alles herunterladen' })).toBeInTheDocument()
  })

  it('says when there are no files and no photos', async () => {
    photos = []
    renderSection()

    expect(await screen.findByText('Noch keine Unterlagen')).toBeInTheDocument()
    expect(await screen.findByText('Keine Fotos am Auftrag')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Alles herunterladen' })).not.toBeInTheDocument()
  })

  it('says that the order photos are loading and offers a retry when they fail', async () => {
    let answer: (response: Response) => void = () => {}
    fetchMock.mockImplementation(async (input) =>
      String(input).endsWith('/orders/order-1/documents')
        ? new Promise<Response>((resolve) => (answer = resolve))
        : jsonResponse({ data: [] }),
    )
    renderSection()

    const group = await screen.findByRole('group', { name: 'Fotos des Auftrags' })
    expect(within(group).getByText('Lädt…')).toBeInTheDocument()
    answer(jsonResponse({}, 500))

    expect(await within(group).findByText('Fotos nicht geladen')).toBeInTheDocument()
    expect(within(group).getByRole('button', { name: 'Erneut versuchen' })).toBeInTheDocument()
  })

  it('offers a retry when the files do not load', async () => {
    fetchMock.mockImplementation(async () => jsonResponse({}, 500))
    renderSection()

    expect(await screen.findByText('Unterlagen nicht geladen')).toBeInTheDocument()
  })

  it('shows nothing without the warranty claim right', () => {
    const { container } = renderSection('DRAFT', 'TECH')

    expect(container).toBeEmptyDOMElement()
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
