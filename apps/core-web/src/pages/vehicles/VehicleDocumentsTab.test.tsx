import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import { accessForRole } from '@/access/test-access'
import type { FixtureRole } from '@/access/role-permissions'
import { fetchWithAuth } from '@/api/client'
import { useCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import { ensureNamespaceLoaded, i18n } from '@/lib/i18n'
import { VehicleOrderTabs } from './VehicleOrderTabs'
import { VehicleDocumentsTab } from './VehicleDocumentsTab'

vi.mock('@/api/client', () => ({ fetchWithAuth: vi.fn() }))
const authState = vi.hoisted(() => ({ role: 'ADMIN' as string }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(authState.role as FixtureRole) }))
vi.mock('./useVehicleHistory', () => ({
  useVehicleHistory: () => ({ invoices: { rows: [], total: 0 }, workshopOrders: { rows: [], total: 0 } }),
}))
vi.mock('./VehicleHistoryControls', () => ({ HistoryCount: () => null, HistoryLoadMore: () => null }))
vi.mock('@/features/legacy-history/LegacyHistoryTab', () => ({ LegacyHistoryTabContent: () => null }))

const vehicle = { id: 'veh-1', plate: 'W-3649AB', make: 'VW', model: 'Golf', year: 2021 } as never

const atVehicle = {
  id: 'doc-1',
  category: 'OTHER',
  fileName: 'zulassung.pdf',
  mimeType: 'application/pdf',
  sizeBytes: 10,
  uploadedAt: '2026-01-05T09:30:00.000Z',
  uploadedBy: 'Sabine Berater',
  deletedAt: null,
  deletedBy: null,
  workshopOrderId: null,
  workshopOrderNumber: null,
  previousHolder: true,
}
const atOrder = { ...atVehicle, id: 'doc-2', fileName: 'gutachten.pdf', workshopOrderId: 'wo-1', workshopOrderNumber: 'WO-1', previousHolder: false }
const damage = {
  id: 'media-1',
  source: 'CHECK_IN',
  taskTitle: null,
  workshopOrderId: 'wo-1',
  workshopOrderNumber: 'WO-1',
  mimeType: 'image/jpeg',
  uploadedAt: '2026-01-05T08:00:00.000Z',
  uploadedBy: 'Tom Mechanik',
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
let listed: { documents: unknown[]; photos: unknown[] }
let listStatus: number
const calls = () => vi.mocked(fetchWithAuth).mock.calls.map(([url, init]) => `${init?.method ?? 'GET'} ${String(url)}`)

function renderWith(node: React.ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <MemoryRouter>
      <QueryClientProvider client={client}>{node}</QueryClientProvider>
    </MemoryRouter>,
  )
}
const renderTab = () => renderWith(<VehicleDocumentsTab vehicle={vehicle} />)

beforeAll(async () => {
  await ensureNamespaceLoaded('workshop')
  await ensureNamespaceLoaded('vehicles')
})

beforeEach(async () => {
  authState.role = 'ADMIN'
  listed = { documents: [atVehicle, atOrder], photos: [damage] }
  listStatus = 200
  await i18n.changeLanguage('de')
  vi.mocked(fetchWithAuth).mockReset()
  vi.mocked(fetchWithAuth).mockImplementation(async (_url, init) =>
    init?.method ? json({}) : listStatus === 200 ? json(listed) : json({ message: 'no' }, listStatus),
  )
})

afterEach(cleanup)

describe('VehicleDocumentsTab (AUT-3649)', () => {
  it('is a tab of the vehicle file that loads the files only when opened', async () => {
    renderWith(<VehicleOrderTabs vehicle={{ ...(vehicle as object), workshop_orders: [], sales_orders: [], invoices: [] } as never} />)
    expect(calls()).toEqual([])
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Dokumente' }), { button: 0 })
    expect(await screen.findByText('zulassung.pdf')).toBeTruthy()
    expect(calls()).toEqual(['GET /api/vehicles/veh-1/documents'])
  })

  it('shows files and order photos with date, kind and the order they belong to', async () => {
    renderTab()
    const rows = await screen.findAllByTestId('order-document')
    expect(rows[0].textContent).toContain('05.01.2026')
    expect(within(rows[0]).getByRole('combobox', { name: 'Art: zulassung.pdf' }).textContent).toContain('Sonstiges')
    expect(within(rows[0]).queryByRole('link')).toBeNull()
    expect(within(rows[1]).getByRole('link', { name: 'Auftrag WO-1' }).getAttribute('href')).toBe('/workshop/orders/wo-1')
    const photo = screen.getByTestId('order-photo')
    expect(photo.textContent).toContain('Foto · Annahme')
    expect(within(photo).getByRole('link', { name: 'Auftrag WO-1' })).toBeTruthy()
  })

  it('marks only the file that may name a previous holder, in both languages', async () => {
    renderTab()
    const rows = await screen.findAllByTestId('order-document')
    expect(within(rows[0]).getByText('Vorbesitzer')).toBeTruthy()
    expect(within(rows[1]).queryByText('Vorbesitzer')).toBeNull()
    cleanup()
    await i18n.changeLanguage('en')
    await ensureNamespaceLoaded('workshop')
    renderTab()
    expect(await screen.findByText('Previous holder')).toBeTruthy()
  })

  it('uploads, deletes and takes photos at the vehicle', async () => {
    renderTab()
    const rows = await screen.findAllByTestId('order-document')
    expect(screen.getByTestId('order-document-camera-input').getAttribute('capture')).toBe('environment')
    fireEvent.change(screen.getByTestId('order-document-file-input'), { target: { files: [new File(['x'], 'z.pdf', { type: 'application/pdf' })] } })
    fireEvent.click(within(rows[1]).getByRole('button', { name: 'Löschen' }))
    await waitFor(() => {
      expect(calls()).toContain('POST /api/vehicles/veh-1/documents')
      expect(calls()).toContain('DELETE /api/vehicles/veh-1/documents/doc-2')
    })
  })

  it('offers adding and file actions in Cmd+K for the vehicle', async () => {
    renderTab()
    await screen.findAllByTestId('order-document')
    const palette = renderHook(() => useCurrentRecordActions({ entity: 'vehicle', id: 'veh-1' }))
    await waitFor(() =>
      expect(palette.result.current.map((action) => action.id)).toEqual(
        expect.arrayContaining(['orderDocument.add', 'orderDocument.camera', 'orderDocument.open', 'orderDocument.delete']),
      ),
    )
  })

  it('shows the empty state', async () => {
    listed = { documents: [], photos: [] }
    renderTab()
    expect(await screen.findByText('Noch keine Dokumente')).toBeTruthy()
    expect(screen.queryAllByRole('listitem')).toHaveLength(0)
  })

  it('says that the list could not be loaded', async () => {
    listStatus = 500
    renderTab()
    expect((await screen.findByRole('alert')).textContent).toContain('Dokumente nicht geladen')
  })

  it('shows accounting and the mechanic nothing to change and asks for nothing', () => {
    for (const role of ['ACCOUNTING', 'TECH']) {
      authState.role = role
      renderTab()
      expect(screen.queryByTestId('order-document-drop-zone')).toBeNull()
      cleanup()
    }
  })
})
