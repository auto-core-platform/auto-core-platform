import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import deFinance from '../../../../../locales/de/finance.json'
import type { ReceivableRow, ReceivablesSummary } from '@/api/receivables'
import { createReceivableFlagActions } from '@/features/actions/receivable-flag-actions'
import { i18n } from '@/lib/i18n'
import { parseReceivablesFilter, receivablesFilterQuery } from '@/lib/receivables-filter'
import { registerGermanUiForTests } from '@/test/german-ui'
import { ReceivableFlagCell } from './receivable-flag-cell'
import { ReceivablesSummaryHeader } from './receivables-summary'
import { useReceivableFlags } from './use-receivable-flags'

const state = vi.hoisted(() => ({ may: true, fetch: vi.fn(), error: vi.fn(), success: vi.fn() }))
vi.mock('@/api/client', () => ({ fetchWithAuth: state.fetch }))
vi.mock('@/access/use-access', () => ({ useAccess: () => ({}) }))
vi.mock('@/access/access', () => ({ can: () => state.may }))
vi.mock('sonner', () => ({ toast: { error: state.error, success: state.success } }))

registerGermanUiForTests()
afterEach(() => {
  cleanup()
  state.may = true
  vi.clearAllMocks()
})

const copy = deFinance.receivables.flag
const row = (flag?: ReceivableRow['flag']) =>
  ({ id: 'aaaa-1', invoiceNumber: 'RE-1001', customerName: 'Muster GmbH', flag }) as ReceivableRow
const marked = row({ kind: 'INSTALMENT_AGREEMENT', note: '3 Raten', until: '2030-03-31' })

/** The list's row cell and dialog, wired the way the table wires them. */
function Harness({ item }: { item: ReceivableRow }) {
  const flags = useReceivableFlags([item])
  return (
    <>
      <ReceivableFlagCell row={item} onFlag={flags.onFlag} />
      {flags.dialog}
    </>
  )
}

const wrap = (node: ReactNode) => render(<QueryClientProvider client={new QueryClient()}>{node}</QueryClientProvider>)

describe('marking open items (AUT-4209)', () => {
  it('shows kind, note and end date of a marked item', () => {
    wrap(<Harness item={marked} />)
    expect(screen.getByText(copy.kinds.INSTALMENT_AGREEMENT)).toBeInTheDocument()
    expect(screen.getByText('3 Raten')).toBeInTheDocument()
    expect(screen.getByTestId('receivable-flag').textContent).toContain('31.03.2030')
  })

  it('offers no button without the right and a dash for an unmarked item', () => {
    state.may = false
    wrap(<Harness item={row()} />)
    expect(screen.queryByRole('button')).toBeNull()
    expect(screen.getByTestId('receivable-flag').textContent).toBe('–')
  })

  it('saves the default kind with the note', async () => {
    state.fetch.mockResolvedValue(new Response('{}', { status: 200 }))
    wrap(<Harness item={row()} />)
    fireEvent.click(screen.getByRole('button', { name: 'RE-1001 kennzeichnen' }))
    fireEvent.change(screen.getByLabelText(copy.note), { target: { value: 'Lackschaden' } })
    fireEvent.click(screen.getByRole('button', { name: copy.save }))
    await waitFor(() => expect(state.success).toHaveBeenCalledWith(copy.saved))
    const [url, init] = state.fetch.mock.calls[0]
    expect(url).toBe('/api/finance/receivables/aaaa-1/flag')
    expect(init.method).toBe('PUT')
    expect(JSON.parse(init.body)).toEqual({ kind: 'COMPLAINT', note: 'Lackschaden', until: null })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('removes a mark from the dialog', async () => {
    state.fetch.mockResolvedValue(new Response(null, { status: 204 }))
    wrap(<Harness item={marked} />)
    fireEvent.click(screen.getByRole('button', { name: 'Kennzeichen von RE-1001 ändern' }))
    fireEvent.click(screen.getByRole('button', { name: copy.clear }))
    await waitFor(() => expect(state.success).toHaveBeenCalledWith(copy.cleared))
    expect(state.fetch.mock.calls[0][1]).toEqual({ method: 'DELETE' })
  })

  it('keeps the dialog open and reports a failed save', async () => {
    state.fetch.mockResolvedValue(new Response('{}', { status: 500 }))
    wrap(<Harness item={row()} />)
    fireEvent.click(screen.getByRole('button', { name: 'RE-1001 kennzeichnen' }))
    fireEvent.click(screen.getByRole('button', { name: copy.save }))
    await waitFor(() => expect(state.error).toHaveBeenCalled())
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })

  it('asks before replacing a dunning block for another reason', async () => {
    state.fetch
      .mockResolvedValueOnce(new Response(JSON.stringify({ code: 'RECEIVABLE_FLAG_BLOCK_EXISTS' }), { status: 409 }))
      .mockResolvedValueOnce(new Response('{}', { status: 200 }))
    wrap(<Harness item={row()} />)
    fireEvent.click(screen.getByRole('button', { name: 'RE-1001 kennzeichnen' }))
    fireEvent.click(screen.getByRole('button', { name: copy.save }))
    expect(await screen.findByRole('alert')).toHaveTextContent(copy.blockExists)
    expect(state.error).not.toHaveBeenCalled()
    expect(JSON.parse(state.fetch.mock.calls[0][1].body)).not.toHaveProperty('replaceBlock')
    fireEvent.click(screen.getByRole('button', { name: copy.replaceBlock }))
    await waitFor(() => expect(state.success).toHaveBeenCalledWith(copy.saved))
    expect(JSON.parse(state.fetch.mock.calls[1][1].body)).toMatchObject({ replaceBlock: true })
  })

  it('offers one Cmd+K entry per row, removing only for marked ones', () => {
    const [set, clear] = createReceivableFlagActions(i18n.getFixedT(null, 'finance'))
    const rows = [row(), { ...marked, id: 'bbbb-2' }]
    const children = (action: typeof set) => (typeof action.children === 'function' ? action.children({ rows }, { openFlag: vi.fn(), clearFlag: vi.fn() }) : [])
    expect(children(set).map((child) => child.id)).toEqual(['receivables.setFlag.aaaa1', 'receivables.setFlag.bbbb2'])
    expect(children(clear).map((child) => child.id)).toEqual(['receivables.clearFlag.bbbb2'])
  })

  it('names the disputed share only when there is one', () => {
    const summary = (totalDisputed: string) =>
      ({ totalOutstanding: '100.00', totalOverdue: '0.00', totalDisputed, creditInvoiceCount: 0, nonEurInvoiceCount: 0, buckets: [] }) as unknown as ReceivablesSummary
    const header = (value: string) => (
      <ReceivablesSummaryHeader summary={summary(value)} isPending={false} isError={false} activeBucket={undefined} onBucketChange={() => {}} />
    )
    const view = render(header('0.00'))
    expect(screen.queryByTestId('receivables-total-disputed')).toBeNull()
    view.rerender(header('40.00'))
    expect(screen.getByTestId('receivables-total-disputed').textContent).toContain('40,00')
  })

  it('keeps the mark filter in the URL and the API query and drops unknown values', () => {
    const filter = parseReceivablesFilter(new URLSearchParams('flag=COMPLAINT'))
    expect(receivablesFilterQuery(filter).toString()).toBe('flag=COMPLAINT')
    expect(parseReceivablesFilter(new URLSearchParams('flag=OTHER'))).toEqual({})
  })
})
