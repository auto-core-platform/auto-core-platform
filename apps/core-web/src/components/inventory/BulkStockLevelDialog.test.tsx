import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { toast } from 'sonner'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { fetchWithAuth } from '@/api/client'
import { purchaseOrderKeys } from '@/api/purchase-orders'
import { registerGermanUiForTests } from '@/test/german-ui'
import deErrors from '../../../../../locales/de/errors.json'
import deInventory from '../../../../../locales/de/inventory.json'
import { BulkStockLevelDialog } from './BulkStockLevelDialog'

registerGermanUiForTests()

vi.mock('@/api/client', () => ({ API_BASE_URL: 'http://127.0.0.1:3000', fetchWithAuth: vi.fn() }))
vi.mock('@/api/auth-session', () => ({
  useAuthSession: () => ({ data: { activeSiteId: 'site-g', activeTenant: { id: 't1' } } }),
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const copy = deInventory.bulk.stockLevel
const limits = deInventory.stockLevel
const wien = { id: 'site-w', code: 'W', name: 'Wien', legalEntityId: 'le-1', legalEntityName: 'Werk' }
const graz = { id: 'site-g', code: 'G', name: 'Graz', legalEntityId: 'le-1', legalEntityName: 'Werk' }
const items = [
  { id: 'item-1', sku: 'OF-1' },
  { id: 'item-2', sku: 'OF-2' },
]
const counts = { created: 1, changed: 1, removed: 0, unchanged: 0 }

const http = (status: number, body: unknown) => ({ ok: status < 400, status, json: async () => body }) as Response

let sites: unknown[]
let posts: Array<Record<string, unknown>>
let answer: (body: Record<string, unknown>) => Response | Promise<Response>

beforeEach(() => {
  vi.clearAllMocks()
  sites = [wien, graz]
  posts = []
  answer = (body) => http(200, { applied: !body.dryRun, ...counts, failed: [] })
  vi.mocked(fetchWithAuth).mockImplementation(async (url, init) => {
    if (String(url) === '/api/me/sites') return http(200, sites)
    if (String(url) === '/api/inventory/stock-levels/bulk') {
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>
      posts.push(body)
      return answer(body)
    }
    throw new Error(`Unexpected request: ${String(url)}`)
  })
})

function renderDialog() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  const invalidate = vi.spyOn(client, 'invalidateQueries')
  const callbacks = { onOpenChange: vi.fn(), onDone: vi.fn(), onPartial: vi.fn() }
  render(
    <QueryClientProvider client={client}>
      <BulkStockLevelDialog items={items} open {...callbacks} />
    </QueryClientProvider>,
  )
  return { ...callbacks, invalidate }
}

const button = (name: string) => screen.getByRole('button', { name })
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })

/** The form is ready once the sites are loaded. */
async function siteLoaded(name = 'Graz') {
  await waitFor(() => expect(screen.getByRole('combobox', { name: copy.site })).toHaveTextContent(name))
}

async function preview() {
  await waitFor(() => expect(button(copy.preview)).toBeEnabled())
  fireEvent.click(button(copy.preview))
  await screen.findByText(copy.previewHeading)
}

describe('BulkStockLevelDialog (AUT-4903)', () => {
  it('WHEN values are set THEN the preview only asks the server and confirming sends the same request', async () => {
    const { onDone, onOpenChange, invalidate } = renderDialog()
    await siteLoaded()
    type(limits.minStock, '4')
    type(limits.refillTo, '10')
    await preview()

    const request = { siteId: 'site-g', itemIds: ['item-1', 'item-2'], min_stock: 4, refill_to: 10 }
    expect(posts).toEqual([{ ...request, dryRun: true }])
    expect(screen.getByText('Standort: Graz')).toBeInTheDocument()
    expect(screen.getByText(copy.counts.created).nextSibling).toHaveTextContent('1')
    expect(invalidate).not.toHaveBeenCalled()

    fireEvent.click(button(copy.confirm))

    await waitFor(() => expect(onDone).toHaveBeenCalledOnce())
    expect(posts[1]).toEqual(request)
    expect(onOpenChange).toHaveBeenCalledWith(false)
    expect(toast.success).toHaveBeenCalledWith('Bestandsgrenzen von 2 Teilen geändert')
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['inventory'] })
    expect(invalidate).toHaveBeenCalledWith({ queryKey: purchaseOrderKeys.replenishment() })
  })

  it('WHEN another site is picked and the refill quantity stays empty THEN it is left out of the request', async () => {
    renderDialog()
    await siteLoaded()
    fireEvent.click(screen.getByRole('combobox', { name: copy.site }))
    fireEvent.click(await screen.findByRole('option', { name: 'Wien' }))
    type(limits.minStock, '2')
    await preview()

    expect(posts).toEqual([{ siteId: 'site-w', itemIds: ['item-1', 'item-2'], min_stock: 2, dryRun: true }])
  })

  it('WHEN values are removed THEN the minimum is sent as null', async () => {
    renderDialog()
    await siteLoaded()
    fireEvent.click(screen.getByRole('radio', { name: copy.modeRemove }))
    expect(screen.queryByLabelText(limits.minStock)).not.toBeInTheDocument()
    await preview()

    expect(posts).toEqual([{ siteId: 'site-g', itemIds: ['item-1', 'item-2'], min_stock: null, dryRun: true }])
  })

  it('WHEN the user has one site THEN no site is asked for', async () => {
    sites = [graz]
    renderDialog()
    type(limits.minStock, '2')
    await waitFor(() => expect(button(copy.preview)).toBeEnabled())

    expect(screen.queryByRole('combobox')).not.toBeInTheDocument()
  })

  it('WHEN the minimum is missing or above the refill quantity THEN the preview is disabled with its reason', async () => {
    renderDialog()
    await siteLoaded()
    expect(screen.getByLabelText(limits.minStock)).toHaveAttribute('aria-required', 'true')
    expect(button(copy.preview)).toBeDisabled()
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent(copy.reasons.minMissing)

    type(limits.minStock, '5')
    type(limits.refillTo, '3')

    expect(button(copy.preview)).toBeDisabled()
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent(limits.fixReason)
    expect(screen.getByRole('alert')).toHaveTextContent(limits.errors.belowMin)
  })

  it('WHEN nothing would change THEN confirming is disabled with its reason', async () => {
    answer = () => http(200, { applied: false, created: 0, changed: 0, removed: 0, unchanged: 2, failed: [] })
    renderDialog()
    type(limits.minStock, '5')
    await preview()

    expect(button(copy.confirm)).toBeDisabled()
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent(copy.reasons.nothingToChange)
    fireEvent.click(button(copy.back))
    expect(screen.getByLabelText(limits.minStock)).toHaveValue('5')
  })

  it('WHEN the preview opens THEN it shows every count before anything is written', async () => {
    const failed = ['item-2', 'item-3', 'item-4'].map((itemId) => ({ itemId, sku: itemId, code: 'CATALOG_ITEM_INACTIVE' }))
    answer = () => http(200, { applied: false, created: 5, changed: 2, removed: 0, unchanged: 1, failed })
    renderDialog()
    type(limits.minStock, '5')
    await preview()

    const shown = (label: string) => screen.getByText(label).nextSibling?.textContent
    expect({
      created: shown(copy.counts.created),
      changed: shown(copy.counts.changed),
      removed: shown(copy.counts.removed),
      unchanged: shown(copy.counts.unchanged),
      failed: shown(copy.counts.failed),
    }).toEqual({ created: '5', changed: '2', removed: '0', unchanged: '1', failed: '3' })
    expect(posts.map((body) => body.dryRun)).toEqual([true])
  })

  it('WHEN parts are refused THEN they are grouped by reason and stay selected after confirming', async () => {
    const failed = [
      { itemId: 'item-2', sku: 'OF-2', code: 'STOCK_QUANTITY_NOT_WHOLE' },
      { itemId: 'item-3', sku: 'OF-3', code: 'STOCK_QUANTITY_NOT_WHOLE' },
      { itemId: 'item-1', sku: null, code: 'CATALOG_ITEM_NOT_FOUND' },
    ]
    answer = (body) => http(200, { applied: !body.dryRun, ...counts, failed })
    const { onDone, onPartial, onOpenChange } = renderDialog()
    type(limits.minStock, '1,5')
    await preview()

    const lines = within(screen.getByRole('alert')).getAllByRole('listitem')
    expect(lines.map((line) => line.textContent)).toEqual([
      `2 Teile (OF-2, OF-3): ${deErrors.codes.STOCK_QUANTITY_NOT_WHOLE}`,
      `1 Teil (OF-1): ${deErrors.codes.CATALOG_ITEM_NOT_FOUND}`,
    ])
    fireEvent.click(button(copy.confirm))

    expect(await screen.findByText(copy.resultHeading)).toBeInTheDocument()
    expect(onPartial).toHaveBeenCalledWith(['item-2', 'item-3', 'item-1'])
    expect(onDone).not.toHaveBeenCalled()
    // The corner button of every dialog has the same name.
    fireEvent.click(screen.getByText(copy.close, { selector: 'button' }))
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it('WHEN the dialog is dismissed while the request runs THEN it stays open', async () => {
    let release!: (response: Response) => void
    answer = () => new Promise<Response>((resolve) => { release = resolve })
    const { onOpenChange } = renderDialog()
    type(limits.minStock, '5')
    await waitFor(() => expect(button(copy.preview)).toBeEnabled())
    fireEvent.click(button(copy.preview))
    await waitFor(() => expect(posts).toHaveLength(1))

    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })

    expect(onOpenChange).not.toHaveBeenCalled()
    release(http(200, { applied: false, ...counts, failed: [] }))
    expect(await screen.findByText(copy.previewHeading)).toBeInTheDocument()
  })

  it('WHEN the server refuses the request THEN the error shows and the entries stay', async () => {
    answer = () => http(403, { statusCode: 403 })
    renderDialog()
    type(limits.minStock, '5')
    await waitFor(() => expect(button(copy.preview)).toBeEnabled())
    fireEvent.click(button(copy.preview))

    expect(await screen.findByRole('alert')).not.toBeEmptyDOMElement()
    expect(screen.getByLabelText(limits.minStock)).toHaveValue('5')
  })
})
