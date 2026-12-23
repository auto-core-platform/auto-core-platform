import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import type { FixtureRole } from '@/access/role-permissions'
import { fetchWithAuth } from '@/api/client'
import deFinance from '../../../../../locales/de/finance.json'
import { CloseLegacyStock } from './legacy-open-items-close'

vi.mock('@/api/client', () => ({ fetchWithAuth: vi.fn() }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const labels = deFinance.legacyOpenItems.close
const FIRST = { legal_entity_id: 'le-1', legal_entity_name: 'Alpha GmbH', count: 3, remaining_amount: '88.00', as_of: '2026-11-01' }
const SECOND = { ...FIRST, legal_entity_id: 'le-2', legal_entity_name: 'Beta GmbH', count: 1, remaining_amount: '5.00' }

function mockApi(candidates: (typeof FIRST)[], postStatus = 204) {
  vi.mocked(fetchWithAuth).mockImplementation(async (_url, init) =>
    init?.method === 'POST'
      ? new Response(postStatus === 204 ? null : JSON.stringify({ code: 'LEGACY_OPEN_ITEM_CLOSURE_OUTDATED' }), { status: postStatus })
      : new Response(JSON.stringify({ legal_entities: candidates })),
  )
}

const posted = () => vi.mocked(fetchWithAuth).mock.calls.filter(([, init]) => init?.method === 'POST')

function renderClose(role: FixtureRole = 'ADMIN', entry = '/') {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[entry]}>
        <CloseLegacyStock access={accessForRole(role)} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('CloseLegacyStock', () => {
  beforeEach(() => vi.mocked(fetchWithAuth).mockReset())
  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
  })

  it('confirms with count, sum and snapshot day and posts the confirmed numbers of the picked entity', async () => {
    mockApi([FIRST, SECOND])
    renderClose('OWNER')
    fireEvent.click(await screen.findByRole('button', { name: labels.action }))
    expect(screen.getByTestId('legacy-close-summary')).toHaveTextContent(/3.*88,00.*01\. Nov\. 2026/)
    fireEvent.click(screen.getByRole('radio', { name: 'Beta GmbH' }))
    fireEvent.click(screen.getByRole('button', { name: labels.confirm }))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(labels.done))
    expect(JSON.parse(String(posted()[0]?.[1]?.body))).toEqual({
      legal_entity_id: 'le-2',
      expected_count: 1,
      expected_remaining_amount: '5.00',
      expected_as_of: '2026-11-01',
    })
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  })

  it('keeps the dialog open and shows the error when the stock changed', async () => {
    mockApi([FIRST], 409)
    renderClose()
    fireEvent.click(await screen.findByRole('button', { name: labels.action }))
    fireEvent.click(screen.getByRole('button', { name: labels.confirm }))
    await waitFor(() => expect(toast.error).toHaveBeenCalled())
    expect(screen.getByRole('alertdialog')).toBeInTheDocument()
  })

  it('shows no button without a stock, and Cmd+K then says so', async () => {
    mockApi([])
    renderClose('ADMIN', '/?action=legacyOpenItems.close')
    expect(await screen.findByText(labels.nothing)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: labels.action })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: labels.confirm })).not.toBeInTheDocument()
  })

  it('is not offered to accounting and asks the API nothing', () => {
    mockApi([FIRST])
    renderClose('ACCOUNTING')
    expect(screen.queryByRole('button', { name: labels.action })).not.toBeInTheDocument()
    expect(fetchWithAuth).not.toHaveBeenCalled()
  })
})
