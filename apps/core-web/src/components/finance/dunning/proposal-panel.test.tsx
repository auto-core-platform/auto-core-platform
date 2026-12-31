import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import { fetchWithAuth } from '@/api/client'
import { EntityActionConfirmHost } from '@/features/actions/action-confirm-host'
import { useMountedPageActions } from '@/features/actions/use-current-record-actions'
import { ensureNamespaceLoaded, i18n } from '@/lib/i18n'
import { ProposalPanel } from './proposal-panel'

const state = vi.hoisted(() => ({ role: 'OWNER' as 'OWNER' | 'ACCOUNTING' }))

vi.mock('@/access/use-access', async () => {
  const { accessForRole } = await import('@/access/test-access')
  return { useAccess: () => accessForRole(state.role) }
})
vi.mock('@/auth/use-scope-context-digest', () => ({ useScopeContextDigest: () => 'test' }))
vi.mock('@/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/client')>()),
  fetchWithAuth: vi.fn(),
}))

function notice(customerId: string, name: string, open: string, fee: string) {
  return {
    customerId,
    customerName: name,
    level: 1,
    outstandingTotal: open,
    feeTotal: fee,
    feeWithheldCount: 0,
    hasCredit: false,
    positions: [
      {
        invoiceId: `inv-${customerId}`,
        invoiceNumber: `RE-${customerId}`,
        invoiceDate: '2026-01-02',
        dueDate: '2026-01-16',
        daysOverdue: 30,
        level: 1,
        outstanding: open,
        fee,
      },
    ],
  }
}

const anna = notice('a', 'Anna Alpin', '100.00', '5.00')
const bert = notice('b', 'Bert Berg', '50.00', '0.00')

function respond(body: unknown) {
  return { ok: true, status: 200, json: async () => body } as Response
}

const calls = () => vi.mocked(fetchWithAuth).mock.calls.map(([url, init]) => ({ url: String(url), method: init?.method ?? 'GET', init }))
const approveCalls = () => calls().filter((call) => call.method === 'POST' && call.url.endsWith('/approve'))

function renderPanel(legalEntityId = 'le-1') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <ProposalPanel legalEntityId={legalEntityId} />
        <EntityActionConfirmHost />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

const t = (key: string, options?: Record<string, unknown>) => i18n.t(`finance:dunning.${key}` as 'finance:dunning.title', options) as string

async function createProposal() {
  fireEvent.click(screen.getByRole('button', { name: t('proposal.create') }))
  await screen.findByText('Anna Alpin')
}

describe('ProposalPanel', () => {
  beforeAll(async () => {
    await ensureNamespaceLoaded('finance')
  })
  beforeEach(() => {
    state.role = 'OWNER'
    vi.mocked(fetchWithAuth).mockReset()
    vi.mocked(fetchWithAuth).mockImplementation(async (url) => {
      const path = String(url)
      if (path.endsWith('/approve')) {
        return respond({ approvalId: 'ap', notices: [{ id: 'n1' }], dropped: [] })
      }
      const excluded = new URL(path, 'http://x').searchParams.get('excludeCustomerIds')
      const notices = excluded === 'b' ? [anna] : [anna, bert]
      return respond({ referenceDay: '2026-02-15', legalEntityId: 'le-1', notices, paymentTermMissing: [] })
    })
  })

  it('computes nothing on load and approves nothing without an explicit confirmation', async () => {
    renderPanel()
    expect(fetchWithAuth).not.toHaveBeenCalled()

    await createProposal()
    fireEvent.scroll(window)
    fireEvent.click(screen.getByRole('button', { name: t('approve.action') }))
    await screen.findByRole('alertdialog')

    expect(approveCalls()).toHaveLength(0)
    // The confirm host keeps its request outside React: close it so it does not reach the next test.
    fireEvent.click(screen.getByRole('button', { name: 'Abbrechen' }))
  })

  it('shows the number of notices and the total before approving what stayed selected', async () => {
    renderPanel()
    await createProposal()
    fireEvent.click(screen.getByRole('checkbox', { name: t('proposal.selectCustomer', { name: 'Bert Berg' }) }))
    fireEvent.click(screen.getByRole('button', { name: t('approve.action') }))

    const dialog = await screen.findByRole('alertdialog')
    expect(dialog.textContent).toContain('1 Mahnung')
    expect(dialog.textContent).toMatch(/105,00/)

    fireEvent.click(screen.getAllByRole('button', { name: t('approve.action') }).at(-1)!)
    await waitFor(() => expect(approveCalls()).toHaveLength(1))
    expect(JSON.parse(String(approveCalls()[0].init?.body))).toEqual({
      legalEntityId: 'le-1',
      positions: [{ invoiceId: 'inv-a', level: 1 }],
    })
    expect(await screen.findByRole('button', { name: t('approve.undo') })).toBeTruthy()
  })

  it('says at the customer why the fee is left out, and only there (AUT-4872)', async () => {
    vi.mocked(fetchWithAuth).mockResolvedValue(
      respond({
        referenceDay: '2026-02-15',
        legalEntityId: 'le-1',
        notices: [anna, { ...bert, feeWithheldCount: 1 }],
        paymentTermMissing: [],
      }),
    )
    renderPanel()
    await createProposal()

    const reason = screen.getByText('1 Rechnung ohne Spesen: Kunde noch nicht in Verzug')
    expect(reason.closest('li')!.textContent).toContain('Bert Berg')
  })

  it('undoes the whole approval with one call, from Cmd+K too, and offers it again after a refusal', async () => {
    const answer = vi.mocked(fetchWithAuth).getMockImplementation()!
    let undoStatus = 409
    vi.mocked(fetchWithAuth).mockImplementation(async (url, init) => {
      const path = String(url)
      if (path.endsWith('/approve')) return respond({ approvalId: 'ap', notices: [{ id: 'n1' }, { id: 'n2' }], dropped: [] })
      if (!path.endsWith('/undo')) return answer(url, init)
      if (undoStatus === 200) return respond([])
      return new Response(JSON.stringify({ code: 'DUNNING_NOTICE_ALREADY_SENT' }), { status: undoStatus })
    })
    const palette = renderHook(() => useMountedPageActions())
    const undoEntry = () => palette.result.current.find((item) => item.label === t('approve.undo'))
    const undoCalls = () => calls().filter((call) => call.url.endsWith('/approvals/ap/undo'))
    renderPanel()
    await createProposal()
    expect(undoEntry()).toBeUndefined()
    fireEvent.click(screen.getByRole('button', { name: t('approve.action') }))
    await screen.findByRole('alertdialog')
    fireEvent.click(screen.getAllByRole('button', { name: t('approve.action') }).at(-1)!)
    await waitFor(() => expect(undoEntry()).toBeDefined())

    act(() => undoEntry()!.onSelect())
    await waitFor(() => expect(undoCalls()).toHaveLength(1))
    await waitFor(() => expect((screen.getByRole('button', { name: t('approve.undo') }) as HTMLButtonElement).disabled).toBe(false))

    undoStatus = 200
    fireEvent.click(screen.getByRole('button', { name: t('approve.undo') }))
    await waitFor(() => expect(screen.queryByRole('button', { name: t('approve.undo') })).toBeNull())
    expect(undoCalls()).toHaveLength(2)
    expect(undoEntry()).toBeUndefined()
  })

  it('blocks approval with a visible reason when everything is deselected', async () => {
    renderPanel()
    await createProposal()
    for (const name of ['Anna Alpin', 'Bert Berg']) {
      fireEvent.click(screen.getByRole('checkbox', { name: t('proposal.selectCustomer', { name }) }))
    }
    expect(screen.getByTestId('disabled-reason').textContent).toBe(t('approve.noneSelected'))
    expect((screen.getByRole('button', { name: t('approve.action') }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('says why no proposal can be created without a legal entity', () => {
    renderPanel('')
    expect(screen.getByTestId('disabled-reason').textContent).toBe(t('proposal.noLegalEntity'))
  })

  it('lets accounting create a proposal but offers no approval', async () => {
    state.role = 'ACCOUNTING'
    renderPanel()
    await createProposal()
    expect(screen.queryByRole('button', { name: t('approve.action') })).toBeNull()
  })

  it('shows the error with a retry, and an empty state', async () => {
    vi.mocked(fetchWithAuth).mockResolvedValueOnce(new Response('{}', { status: 500 }))
    vi.mocked(fetchWithAuth).mockResolvedValue(
      respond({ referenceDay: '2026-02-15', legalEntityId: 'le-1', notices: [], paymentTermMissing: [] }),
    )
    renderPanel()
    fireEvent.click(screen.getByRole('button', { name: t('proposal.create') }))
    fireEvent.click(await screen.findByRole('button', { name: t('retry') }))
    expect((await screen.findByText(t('proposal.empty'))).textContent).toBe(t('proposal.empty'))
    expect(fetchWithAuth).toHaveBeenCalledTimes(2)
  })
})
