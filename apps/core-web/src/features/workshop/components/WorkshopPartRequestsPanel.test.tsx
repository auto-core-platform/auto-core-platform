import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import { MemoryRouter } from 'react-router-dom'
import { WorkshopPartRequestsPanel } from './WorkshopPartRequestsPanel'
import { deWorkshop } from '@/test/de-workshop'
import { changeUiLanguage } from '@/lib/i18n'
import * as inventoryApi from '@/api/inventory'
import * as workshopApi from '@/api/workshop-part-requests'

const accessRole = vi.hoisted(() => ({ current: 'SALES' }))

vi.mock('@/api/inventory')
vi.mock('@/api/workshop-part-requests')
vi.mock('@/access/use-access', async () => {
  const { accessForRole: forRole } = await import('@/access/test-access')
  return { useAccess: () => forRole(accessRole.current as never) }
})
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const mocked = (fn: unknown) => fn as ReturnType<typeof vi.fn>
const R = deWorkshop.pick.requests

const request = {
  lineItemId: 'line-1',
  orderId: 'order-1',
  orderNumber: 'WO-2026-0003',
  taskId: 'task-1',
  taskTitle: '§57a',
  itemNo: 'WB-1009-BOS',
  description: 'Wischerblatt',
  qty: 1,
  mechanicName: 'Lukas Hofer',
  requestedAt: '2026-03-01T08:00:00.000Z',
}

function renderPanel() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <WorkshopPartRequestsPanel />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('WorkshopPartRequestsPanel', () => {
  beforeEach(async () => {
    vi.clearAllMocks()
    accessRole.current = 'SALES'
    await changeUiLanguage('de')
    mocked(inventoryApi.useInventory).mockReturnValue({
      data: { data: [{ id: 'catalog-1', sku: 'WB-1034-BOS', name: 'Wischerblatt Bosch' }] },
    })
    mocked(workshopApi.useAssignWorkshopPartRequest).mockReturnValue({ mutate: vi.fn(), isPending: false })
    mocked(workshopApi.useSetWorkshopPartPickExclusion).mockReturnValue({ mutateAsync: vi.fn().mockResolvedValue({}) })
  })
  afterEach(cleanup)

  it('shows who requested what and since when', () => {
    mocked(workshopApi.useWorkshopPartRequests).mockReturnValue({ data: [request], isError: false })
    renderPanel()
    expect(screen.getByRole('heading', { name: R.title }).textContent).toBe(R.title)
    expect(screen.getByText(/WB-1009-BOS · Wischerblatt × 1/).textContent).toBe('WB-1009-BOS · Wischerblatt × 1')
    expect(screen.getByText(/WO-2026-0003 · Lukas Hofer/).textContent).toMatch(/^WO-2026-0003 · Lukas Hofer · .+/)
  })

  it.each([null, undefined, '', '  '])('omits the mechanic segment when the name is %j (AUT-2567)', (mechanicName) => {
    mocked(workshopApi.useWorkshopPartRequests).mockReturnValue({ data: [{ ...request, mechanicName }], isError: false })
    renderPanel()
    const line = screen.getByText(/^WO-2026-0003 · /)
    expect(line.textContent).toMatch(/^WO-2026-0003 · \d{2}\.\d{2}\.\d{4}, \d{2}:\d{2}$/)
    expect(screen.queryByText(/Unbekannt/)).toBeNull()
    expect(screen.queryByText(/Lukas Hofer/)).toBeNull()
  })

  it('starts a request without a part number with the text, no leading separator (AUT-2309)', () => {
    mocked(workshopApi.useWorkshopPartRequests).mockReturnValue({
      data: [{ ...request, itemNo: '', description: 'Kennzeichenhalter vorne' }],
      isError: false,
    })
    renderPanel()
    expect(screen.getByText(/Kennzeichenhalter vorne × 1/).textContent).toBe('Kennzeichenhalter vorne × 1')
  })

  it('shows stock and location per hit and marks articles without stock (AUT-2309)', async () => {
    mocked(inventoryApi.useInventory).mockReturnValue({
      data: {
        data: [
          { id: 'c-1', sku: 'WB-1', name: 'Wischer', quantity_available: 13, default_location: 'A-01-02' },
          { id: 'c-2', sku: 'WB-2', name: 'Halter', quantity_available: 0, default_location: null, warehouse_location: null },
        ],
      },
    })
    mocked(workshopApi.useWorkshopPartRequests).mockReturnValue({ data: [request], isError: false })
    renderPanel()
    fireEvent.click(screen.getByRole('button', { name: R.assign }))
    expect((await screen.findByText(/Bestand: 13/)).textContent).toBe('Bestand: 13 · Lagerplatz: A-01-02')
    expect(screen.getByText(R.noStock).getAttribute('data-stock-state')).toBe('out-of-stock')
  })

  it('links the chosen catalog article to the request', async () => {
    const mutate = vi.fn((_vars, options) => options.onSuccess())
    mocked(workshopApi.useAssignWorkshopPartRequest).mockReturnValue({ mutate, isPending: false })
    mocked(workshopApi.useWorkshopPartRequests).mockReturnValue({ data: [request], isError: false })
    renderPanel()
    fireEvent.click(screen.getByRole('button', { name: R.assign }))
    fireEvent.click(await screen.findByText('WB-1034-BOS'))
    await waitFor(() =>
      expect(mutate).toHaveBeenCalledWith(
        { lineItemId: 'line-1', catalogItemId: 'catalog-1' },
        expect.any(Object),
      ),
    )
    expect(toast.success).toHaveBeenCalledWith(R.assigned)
  })

  it('reports a failed assignment', async () => {
    const mutate = vi.fn((_vars, options) => options.onError(new Error('boom')))
    mocked(workshopApi.useAssignWorkshopPartRequest).mockReturnValue({ mutate, isPending: false })
    mocked(workshopApi.useWorkshopPartRequests).mockReturnValue({ data: [request], isError: false })
    renderPanel()
    fireEvent.click(screen.getByRole('button', { name: R.assign }))
    fireEvent.click(await screen.findByText('WB-1034-BOS'))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(R.assignFailed))
  })

  it('renders nothing without open requests', () => {
    mocked(workshopApi.useWorkshopPartRequests).mockReturnValue({ data: [], isError: false })
    const { container } = renderPanel()
    expect(container.textContent).toBe('')
  })

  it('tags the assign button with its registry action id', () => {
    mocked(workshopApi.useWorkshopPartRequests).mockReturnValue({ data: [request], isError: false })
    renderPanel()
    expect(screen.getByRole('button', { name: R.assign }).getAttribute('data-action-id')).toBe('workshopPartRequest.assign')
  })

  it('shows the load error', () => {
    mocked(workshopApi.useWorkshopPartRequests).mockReturnValue({ data: undefined, isError: true })
    renderPanel()
    expect(screen.getByRole('alert').textContent).toBe(R.loadFailed)
  })

  it('renders nothing and does not fetch for roles without task write access', () => {
    accessRole.current = 'ACCOUNTING'
    mocked(workshopApi.useWorkshopPartRequests).mockReturnValue({ data: [], isError: false })
    const { container } = renderPanel()
    expect(container.textContent).toBe('')
    expect(workshopApi.useWorkshopPartRequests).toHaveBeenCalledWith(false, 'open')
  })

  it('shows requests cancelled within 7 days under the "Storniert" filter, without an assign button', () => {
    const cancelled = { ...request, lineItemId: 'line-2', description: 'Dichtung', status: 'CANCELLED', cancelledAt: '2026-03-02T09:00:00.000Z' }
    mocked(workshopApi.useWorkshopPartRequests).mockImplementation((_enabled: boolean, status: string) => ({
      data: status === 'cancelled' ? [cancelled] : [request],
      isError: false,
    }))
    renderPanel()
    expect(screen.queryByText(/Dichtung/)).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('radio', { name: R.filter.cancelled }))
    expect(screen.getByText(/WB-1009-BOS · Dichtung × 1/)).toBeInTheDocument()
    expect(screen.getByText(/ · storniert /)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: R.assign })).not.toBeInTheDocument()
  })

  it('still shows the panel when only cancelled requests exist', () => {
    const cancelled = { ...request, status: 'CANCELLED', cancelledAt: '2026-03-02T09:00:00.000Z' }
    mocked(workshopApi.useWorkshopPartRequests).mockImplementation((_enabled: boolean, status: string) => ({
      data: status === 'cancelled' ? [cancelled] : [],
      isError: false,
    }))
    renderPanel()
    expect(screen.getByText(/ · storniert /)).toBeInTheDocument()
  })

  // AUT-4089
  const advisor = { ...request, lineItemId: 'line-7', itemNo: '', description: 'Keilriemen', source: 'SERVICE_ADVISOR' }

  it('names the service advisor as source, without the mechanic name, and offers assign and exclude', () => {
    mocked(workshopApi.useWorkshopPartRequests).mockReturnValue({ data: [advisor], isError: false })
    renderPanel()
    expect(screen.getByText(/^WO-2026-0003 · /).textContent).toMatch(new RegExp(`^WO-2026-0003 · ${R.source.SERVICE_ADVISOR} · [0-9.]+, [0-9:]+$`))
    expect(screen.getByRole('button', { name: R.assign })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: R.exclude }).getAttribute('data-action-id')).toBe('workshopPartRequest.exclude')
  })

  it('names the mechanic as source and offers no exclude for their request', () => {
    mocked(workshopApi.useWorkshopPartRequests).mockReturnValue({ data: [{ ...request, source: 'MECHANIC' }], isError: false })
    renderPanel()
    expect(screen.getByText(/^WO-2026-0003 · /).textContent).toContain(`${R.source.MECHANIC} · Lukas Hofer`)
    expect(screen.queryByRole('button', { name: R.exclude })).toBeNull()
  })

  it('excludes the line and offers undo in the toast', async () => {
    const mutateAsync = vi.fn().mockResolvedValue({})
    mocked(workshopApi.useSetWorkshopPartPickExclusion).mockReturnValue({ mutateAsync })
    mocked(workshopApi.useWorkshopPartRequests).mockReturnValue({ data: [advisor], isError: false })
    renderPanel()
    fireEvent.click(screen.getByRole('button', { name: R.exclude }))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(R.excluded, expect.anything()))
    expect(mutateAsync).toHaveBeenCalledWith({ lineItemId: 'line-7', excluded: true })
    const [, options] = mocked(toast.success).mock.calls[0]
    expect(options.action.label).toBe(R.undo)
    options.action.onClick()
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledWith({ lineItemId: 'line-7', excluded: false }))
  })

  it('reports a failed exclusion', async () => {
    mocked(workshopApi.useSetWorkshopPartPickExclusion).mockReturnValue({ mutateAsync: vi.fn().mockRejectedValue(new Error('')) })
    mocked(workshopApi.useWorkshopPartRequests).mockReturnValue({ data: [advisor], isError: false })
    renderPanel()
    fireEvent.click(screen.getByRole('button', { name: R.exclude }))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(R.excludeFailed))
  })
})
