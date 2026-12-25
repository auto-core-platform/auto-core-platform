import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, render, renderHook, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { FixtureRole } from '@/access/role-permissions'
import { useApproveAgentProposal, useRejectAgentProposal } from '@/api/agent-proposals'
import { changeUiLanguage } from '@/lib/i18n'
import { BillingOpenFindingsHint, OpenFindingsHint } from './OpenFindingsHint'

const fetchWithAuth = vi.hoisted(() => vi.fn())
vi.mock('@/api/client', () => ({ fetchWithAuth }))

const session = vi.hoisted(() => ({ role: 'SALES' as FixtureRole }))
vi.mock('@/access/use-access', async () => {
  const { accessForRole } = await import('@/access/test-access')
  return { useAccess: () => accessForRole(session.role) }
})

const ORDER = { id: 'order-1', tasks: [{ id: 'task-1', title: 'Auspuff prüfen' }] } as never

const finding = (proposalId: string, status: string, text: string) => ({
  proposal_id: proposalId,
  status,
  workshop_task_id: 'task-1',
  finding_text: text,
})

function answerWith(findings: unknown[]) {
  fetchWithAuth.mockResolvedValue({ ok: true, json: async () => ({ data: findings }) })
}

function renderHint(element = <OpenFindingsHint order={ORDER} />) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const view = render(<QueryClientProvider client={client}>{element}</QueryClientProvider>)
  return { ...view, client, loaded: () => waitFor(() => expect(client.isFetching()).toBe(0)) }
}

describe('OpenFindingsHint (AUT-4464)', () => {
  beforeEach(async () => {
    await changeUiLanguage('de')
    fetchWithAuth.mockReset()
    session.role = 'SALES'
  })

  it('lists an open finding with its task and text', async () => {
    answerWith([finding('p1', 'PENDING', 'Hitzeschild lose')])
    renderHint()
    const hint = await screen.findByTestId('open-findings-hint')
    expect(within(hint).getByRole('heading', { name: 'Offene Befunde' })).toBeInTheDocument()
    expect(within(hint).getByRole('listitem')).toHaveTextContent('Auspuff prüfen: Hitzeschild lose')
  })

  it.each([
    ['approved', 'APPROVED', () => {
      const { mutateAsync } = useApproveAgentProposal()
      return () => mutateAsync('p1')
    }],
    ['rejected', 'REJECTED', () => {
      const { mutateAsync } = useRejectAgentProposal()
      return () => mutateAsync({ id: 'p1' })
    }],
  ])('drops a cached open finding once it is %s on the approvals page', async (_label, status, useDecision) => {
    answerWith([finding('p1', 'PENDING', 'Hitzeschild lose')])
    const { client } = renderHint()
    await screen.findByTestId('open-findings-hint')

    answerWith([finding('p1', status, 'Hitzeschild lose')])
    const { result } = renderHook(useDecision, {
      wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
    })
    await act(() => result.current())

    await waitFor(() => expect(screen.queryByTestId('open-findings-hint')).not.toBeInTheDocument())
  })

  it('asks again when it is opened anew, for an answer given elsewhere', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { staleTime: 300_000 } } })
    const tree = (
      <QueryClientProvider client={client}>
        <OpenFindingsHint order={ORDER} />
      </QueryClientProvider>
    )
    answerWith([finding('p1', 'PENDING', 'Hitzeschild lose')])
    const first = render(tree)
    await screen.findByTestId('open-findings-hint')
    first.unmount()

    answerWith([finding('p1', 'APPROVED', 'Hitzeschild lose')])
    render(tree)
    await waitFor(() => expect(screen.queryByTestId('open-findings-hint')).not.toBeInTheDocument())
  })

  it('keeps the loaded findings when a refresh fails', async () => {
    answerWith([finding('p1', 'PENDING', 'Hitzeschild lose')])
    const { client, loaded } = renderHint()
    await screen.findByTestId('open-findings-hint')

    fetchWithAuth.mockResolvedValue({ ok: false, status: 500, json: async () => ({}) })
    await act(() => client.invalidateQueries())
    await loaded()

    expect(screen.getByTestId('open-findings-hint')).toHaveTextContent('Hitzeschild lose')
    expect(screen.queryByTestId('open-findings-failed')).not.toBeInTheDocument()
  })

  it('leaves out answered and closed findings', async () => {
    answerWith([finding('p1', 'APPROVED', 'Bremsbelag'), finding('p2', 'EXECUTED', 'Wischer'), finding('p3', 'REJECTED', 'Reifen')])
    const { container, loaded } = renderHint()
    await loaded()
    expect(fetchWithAuth).toHaveBeenCalledWith('/api/workshop/orders/order-1/mechanic-findings')
    expect(container).toBeEmptyDOMElement()
  })

  it('shows nothing on an order without a finding', async () => {
    answerWith([])
    const { container, loaded } = renderHint()
    await loaded()
    expect(container).toBeEmptyDOMElement()
  })

  it('says so when the findings could not be loaded', async () => {
    fetchWithAuth.mockResolvedValue({ ok: false, status: 500, json: async () => ({}) })
    renderHint()
    expect(await screen.findByTestId('open-findings-failed')).toHaveTextContent('Befunde nicht geprüft. Bitte neu laden.')
  })

  it('is in English for an English UI', async () => {
    await changeUiLanguage('en')
    answerWith([finding('p1', 'PENDING', 'Heat shield loose')])
    renderHint()
    expect(await screen.findByRole('heading', { name: 'Open findings' })).toBeInTheDocument()
  })

  it('asks for no findings without the permission to read them', async () => {
    session.role = 'TECH'
    const { container, loaded } = renderHint()
    await loaded()
    expect(fetchWithAuth).not.toHaveBeenCalled()
    expect(container).toBeEmptyDOMElement()
  })

  it.each([
    ['before any invoice', false, false, true],
    ['with a further draft to issue', true, true, true],
    ['once the invoice is issued', true, false, false],
  ])('in the billing area %s', async (_label, hasIssuedInvoice, canIssueInvoice, shown) => {
    answerWith([finding('p1', 'PENDING', 'Hitzeschild lose')])
    const { loaded } = renderHint(
      <BillingOpenFindingsHint order={ORDER} hasIssuedInvoice={hasIssuedInvoice} canIssueInvoice={canIssueInvoice} />,
    )
    await loaded()
    expect(screen.queryByTestId('open-findings-hint') !== null).toBe(shown)
  })
})
