import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as requestsApi from '@/api/credit-note-requests'
import { useAccess } from '@/access/use-access'
import { accessForRole } from '@/access/test-access'
import { parseGlobalSearchRecordRef } from '@/components/global-search/global-search-record-route'
import { useCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import { getPaletteDataTableRowId, noteDataTableRowFromElement } from '@/features/shortcuts/shortcut-guard'
import deFinance from '../../../../../locales/de/finance.json'
import { registerGermanUiForTests } from '@/test/german-ui'
import { CreditNoteRequestsQueue } from './CreditNoteRequestsQueue'

registerGermanUiForTests()

vi.mock('@/api/credit-note-requests')
vi.mock('@/access/use-access')

const texts = deFinance.creditNotes.requests
const asMock = <T,>(fn: T) => fn as unknown as ReturnType<typeof vi.fn>
const request = {
  id: 'req-1',
  invoiceId: 'inv-1',
  invoiceNumber: 'RE-1',
  customerName: 'Jane Doe',
  status: 'OPEN',
  mode: 'PARTIAL',
  reason: 'Filter returned',
  lines: [{ description: 'Oil Filter', quantity: '1.000', netAmount: null }],
  totalGross: '60.00',
  requestedByName: 'Sam Seller',
  requestedAt: '2026-01-20T09:00:00.000Z',
}

const convert = vi.fn()

function renderQueue() {
  return render(
    <MemoryRouter>
      <CreditNoteRequestsQueue />
    </MemoryRouter>,
  )
}

function openRequests(state: { data?: object; isError?: boolean; refetch?: () => void }) {
  asMock(requestsApi.useOpenCreditNoteRequests).mockReturnValue({ isError: false, ...state })
}

describe('CreditNoteRequestsQueue (AUT-2952)', () => {
  beforeEach(() => {
    asMock(useAccess).mockReturnValue(accessForRole('ACCOUNTING'))
    asMock(requestsApi.useConvertCreditNoteRequest).mockReturnValue({ mutateAsync: convert, isPending: false })
    convert.mockResolvedValue({ id: 'cn-1' })
    openRequests({ data: { data: [request], total: 1 } })
  })

  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
  })

  it('lists open requests with person and time and converts with one click', () => {
    renderQueue()

    expect(screen.getByRole('heading', { name: 'Angefordert (1)' })).toBeInTheDocument()
    expect(screen.getByText(/Sam Seller · 20/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: texts.convert }))
    expect(convert).toHaveBeenCalledWith('req-1')
  })

  it('offers the focused request its decisions in Strg+K', () => {
    window.history.pushState({}, '', '/finance/credit-notes')
    renderQueue()
    noteDataTableRowFromElement(screen.getByRole('button', { name: texts.reject }))
    const ref = parseGlobalSearchRecordRef('/finance/credit-notes', getPaletteDataTableRowId('/finance/credit-notes'))
    expect(ref).toEqual({ entity: 'credit_note_request', id: 'req-1' })
    const palette = renderHook(() => useCurrentRecordActions(ref))
    expect(palette.result.current.map((item) => item.label)).toEqual([texts.convert, texts.reject])

    act(() => palette.result.current[1].onSelect())
    expect(screen.getByRole('dialog', { name: texts.rejectDialog.title })).toBeInTheDocument()
  })

  it('labels the amounts of a margin-scheme request as gross', () => {
    openRequests({ data: { data: [{ ...request, amountsAreGross: true, lines: [{ description: 'Car', quantity: null, netAmount: '60.00' }] }], total: 1 } })
    renderQueue()

    expect(screen.getByText(/Car · .*60,00.*brutto/)).toBeInTheDocument()
  })

  it('offers SALES no decision', () => {
    asMock(useAccess).mockReturnValue(accessForRole('SALES'))
    renderQueue()

    expect(screen.getByText('Filter returned')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: texts.convert })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: texts.reject })).not.toBeInTheDocument()
  })

  it('shows nothing while there are no open requests', () => {
    openRequests({ data: { data: [], total: 0 } })
    const { container } = renderQueue()

    expect(container).toBeEmptyDOMElement()
  })

  it('says when the requests failed to load and reloads on demand', () => {
    const refetch = vi.fn()
    openRequests({ isError: true, refetch })
    renderQueue()

    expect(screen.getByRole('alert')).toHaveTextContent(texts.loadFailed)
    fireEvent.click(screen.getByRole('button', { name: texts.retry }))
    expect(refetch).toHaveBeenCalledTimes(1)
  })
})
