import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TFunction } from 'i18next'
import { fetchWithAuth } from '@/api/client'
import { EntityActionConfirmHost } from '@/features/actions/action-confirm-host'
import { runUpdateWorkshopOrderTaskStatus } from '@/features/actions/work-order-row-actions'
import { askStockPrepFeeCosts } from './stock-prep-fee-costs'

vi.mock('@/api/client', () => ({ fetchWithAuth: vi.fn() }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
const paint = { lineId: 'line-1', description: 'Lackierung' }
const refusal = {
  response: { status: 409, data: { code: 'WORKSHOP_STOCK_PREP_FEE_COST_MISSING', params: { lines: 'Lackierung' } } },
}

function server(lines: unknown[] | 'down') {
  vi.mocked(fetchWithAuth).mockImplementation(async (_url, init) => {
    if (init?.method === 'PUT') return json({ lines: [] })
    return lines === 'down' ? json({ message: 'down' }, 500) : json({ lines })
  })
}

async function finishRefused() {
  const mutateTask = vi.fn().mockRejectedValueOnce(refusal).mockResolvedValue({})
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <EntityActionConfirmHost />
    </QueryClientProvider>,
  )
  await runUpdateWorkshopOrderTaskStatus('wo-1', 'task-1', 'DONE', mutateTask, ((key: string) => key) as unknown as TFunction<'workshop'>, undefined, {
    onNotApproved: vi.fn(),
    onFeeCostMissing: (resume) => askStockPrepFeeCosts('wo-1', resume),
  })
  return mutateTask
}

const submit = () => screen.getByRole('button', { name: 'Speichern und abschließen' })
const field = () => screen.getByLabelText('Lackierung')

describe('StockPrepFeeCostDialog (AUT-4682)', () => {
  beforeEach(() => vi.mocked(fetchWithAuth).mockReset())
  afterEach(cleanup)

  it('WHEN finishing is refused THEN it asks for the cost, stores it and finishes again', async () => {
    server([paint])
    const mutateTask = await finishRefused()

    expect(await screen.findByLabelText('Lackierung')).toBeRequired()
    expect(submit()).toBeDisabled()
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent('Kosten je Zeile eintragen')

    fireEvent.change(field(), { target: { value: '600' } })
    fireEvent.click(submit())

    await waitFor(() => expect(mutateTask).toHaveBeenCalledTimes(2))
    const put = vi.mocked(fetchWithAuth).mock.calls.find(([, init]) => init?.method === 'PUT')
    expect(put?.[0]).toBe('/api/workshop/orders/wo-1/fee-costs')
    expect(JSON.parse(String(put?.[1]?.body))).toEqual({ lines: [{ lineId: 'line-1', cost: 600 }] })
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('WHEN 0.00 is entered THEN it must be confirmed before saving', async () => {
    server([paint])
    await finishRefused()

    fireEvent.change(await screen.findByLabelText('Lackierung'), { target: { value: '0' } })
    expect(submit()).toBeDisabled()
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent('0,00 € bitte bestätigen')
    fireEvent.click(screen.getByRole('checkbox', { name: '0,00 € bestätigen' }))
    expect(submit()).toBeEnabled()
  })

  it('WHEN another line is set to 0 after the confirmation THEN it must be confirmed again', async () => {
    server([paint, { lineId: 'line-2', description: 'Pickerl' }])
    await finishRefused()

    fireEvent.change(await screen.findByLabelText('Lackierung'), { target: { value: '0' } })
    fireEvent.change(screen.getByLabelText('Pickerl'), { target: { value: '50' } })
    fireEvent.click(screen.getByRole('checkbox', { name: '0,00 € bestätigen' }))
    expect(submit()).toBeEnabled()

    fireEvent.change(screen.getByLabelText('Pickerl'), { target: { value: '0' } })
    expect(submit()).toBeDisabled()
    expect(screen.getByRole('checkbox', { name: '0,00 € bestätigen' })).not.toBeChecked()
  })

  it('WHEN no line is missing a cost any more THEN it finishes without storing anything', async () => {
    server([])
    const mutateTask = await finishRefused()

    fireEvent.click(await screen.findByRole('button', { name: 'Speichern und abschließen' }))

    await waitFor(() => expect(mutateTask).toHaveBeenCalledTimes(2))
    expect(vi.mocked(fetchWithAuth).mock.calls.some(([, init]) => init?.method === 'PUT')).toBe(false)
  })

  it('WHEN the lines cannot be loaded THEN it says so and Escape closes without finishing', async () => {
    server('down')
    const mutateTask = await finishRefused()

    expect(await screen.findByRole('alert')).toBeInTheDocument()
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(mutateTask).toHaveBeenCalledTimes(1)
  })
})
