import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchWithAuth } from '@/api/client'
import { deVehicleStock } from '@/test/de-vehicleStock'
import deCommon from '../../../../../locales/de/common.json'
import { MoveSiteDialog } from './MoveSiteDialog'

vi.mock('@/api/client', async (original) => ({
  ...await original<typeof import('@/api/client')>(),
  fetchWithAuth: vi.fn(),
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const text = deVehicleStock.moveSite
const vehicle = { id: 'veh-1', location_id: 'lot-wien' }
const graz = { id: 'site-graz', name: 'Graz', lots: [{ id: 'lot-graz', name: 'Hof Graz' }] }

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

/** Answers the targets request with `sites` and each move with the next entry of `moves`. */
function mockApi(sites: unknown[], ...moves: Response[]) {
  vi.mocked(fetchWithAuth).mockImplementation(async (input) =>
    String(input).endsWith('/move-targets') ? json({ sites }) : moves.shift()!,
  )
}

const sentBodies = () =>
  vi.mocked(fetchWithAuth).mock.calls
    .filter(([url]) => String(url).endsWith('/move-site'))
    .map(([, init]) => JSON.parse(String(init?.body)))

function renderDialog() {
  const onOpenChange = vi.fn()
  const onMoved = vi.fn()
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MoveSiteDialog vehicle={vehicle} open onOpenChange={onOpenChange} onMoved={onMoved} />
    </QueryClientProvider>,
  )
  return { onOpenChange, onMoved }
}

async function chooseGraz() {
  fireEvent.change(await screen.findByRole('combobox', { name: text.site }), { target: { value: graz.id } })
  fireEvent.change(screen.getByRole('combobox', { name: text.lot }), { target: { value: 'lot-graz' } })
}

describe('MoveSiteDialog (AUT-3590)', () => {
  beforeEach(() => vi.clearAllMocks())
  afterEach(cleanup)

  it('WHEN a site and lot are chosen THEN the vehicle is moved and the page is told', async () => {
    mockApi([graz], json({}, 201))
    const { onMoved } = renderDialog()

    await screen.findByRole('combobox', { name: text.site })
    expect(screen.getByRole('button', { name: text.submit })).toBeDisabled()
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent(text.pickBoth)
    await chooseGraz()
    fireEvent.click(screen.getByRole('button', { name: text.submit }))

    await waitFor(() => expect(onMoved).toHaveBeenCalled())
    expect(sentBodies()).toEqual([
      { toSiteId: graz.id, toLocationId: 'lot-graz', expectedLocationId: 'lot-wien' },
    ])
    expect(toast.success).toHaveBeenCalledWith(text.done, { description: undefined })
  })

  it('WHEN a sale draft is open THEN the move is only repeated with the draft after confirming', async () => {
    const refusal = { code: 'VEHICLE_MOVE_OPEN_SALE_DRAFT', saleNumber: 'VS-7', params: { saleNumber: 'VS-7' } }
    mockApi([graz], json(refusal, 409), json({}, 201))
    const { onOpenChange, onMoved } = renderDialog()

    await chooseGraz()
    fireEvent.click(screen.getByRole('button', { name: text.submit }))
    expect(await screen.findByRole('alert')).toHaveTextContent('VS-7')
    expect(onOpenChange).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: text.submitWithDraft }))

    await waitFor(() => expect(onMoved).toHaveBeenCalled())
    expect(sentBodies()[1]).toMatchObject({ moveDraftSales: true })
    expect(toast.success).toHaveBeenCalledWith(text.done, {
      description: text.invoiceAt.replace('{{site}}', 'Graz'),
    })
  })

  it('WHEN the move is refused THEN the reason is shown and the dialog stays open', async () => {
    mockApi([graz], json({ code: 'VEHICLE_MOVE_PREP_OPEN' }, 409))
    const { onOpenChange } = renderDialog()

    await chooseGraz()
    fireEvent.click(screen.getByRole('button', { name: text.submit }))

    expect(await screen.findByRole('alert')).toHaveTextContent('Eine Aufbereitung läuft. Erst abschließen.')
    expect(onOpenChange).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: text.submit })).toBeEnabled()
  })

  it('WHEN the move is still running THEN the dialog cannot be closed', async () => {
    vi.mocked(fetchWithAuth).mockImplementation((input) =>
      String(input).endsWith('/move-targets') ? Promise.resolve(json({ sites: [graz] })) : new Promise(() => {}),
    )
    const { onOpenChange } = renderDialog()

    await chooseGraz()
    fireEvent.click(screen.getByRole('button', { name: text.submit }))
    await waitFor(() => expect(screen.getByRole('button', { name: deCommon.actions.cancel })).toBeDisabled())
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })

    expect(onOpenChange).not.toHaveBeenCalled()
  })

  it('WHEN no other site exists THEN the dialog says so', async () => {
    mockApi([])
    renderDialog()

    expect(await screen.findByText(text.noSites)).toBeInTheDocument()
    expect(screen.queryByRole('combobox')).toBeNull()
  })

  it('WHEN the sites cannot be loaded THEN the error is shown', async () => {
    vi.mocked(fetchWithAuth).mockResolvedValue(json({}, 500))
    renderDialog()

    expect(await screen.findByRole('alert')).toHaveTextContent(text.loadFailed)
  })

  it('WHEN the chosen site has no vehicle lot THEN the button says why it is disabled', async () => {
    mockApi([{ ...graz, lots: [] }])
    renderDialog()

    fireEvent.change(await screen.findByRole('combobox', { name: text.site }), { target: { value: graz.id } })

    expect(screen.getByTestId('disabled-reason')).toHaveTextContent(text.noLots)
  })
})
