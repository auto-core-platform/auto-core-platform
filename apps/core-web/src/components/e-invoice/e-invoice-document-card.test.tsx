import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { registerGermanUiForTests } from '@/test/german-ui'
import { EntityActionConfirmHost } from '@/features/actions/action-confirm-host'
import de from '../../../../../locales/de/common.json'
import { SIDE_ACTION } from '@/components/document/SideCardHeader'
import { CardPlaceContext } from '@/lib/utils'
import { EInvoiceDocumentCard } from './EInvoiceDocumentCard'

registerGermanUiForTests()

const fetchJsonWithAuth = vi.hoisted(() => vi.fn())
const fetchWithAuth = vi.hoisted(() => vi.fn())
const triggerBlobDownload = vi.hoisted(() => vi.fn())
const denied = vi.hoisted(() => ({ values: new Set<string>() }))
vi.mock('@/api/api-error', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/api-error')>()),
  fetchJsonWithAuth: (...args: unknown[]) => fetchJsonWithAuth(...args),
}))
vi.mock('@/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/client')>()),
  fetchWithAuth: (...args: unknown[]) => fetchWithAuth(...args),
}))
vi.mock('@/lib/download', () => ({ triggerBlobDownload }))
vi.mock('@/access/access', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/access/access')>()),
  can: (_access: unknown, permission: string) => !denied.values.has(permission),
}))
vi.mock('@/features/actions/use-action-access', () => ({ useActionAccess: () => ({ ready: true }) }))

const copy = de.eInvoice.document

const status = (overrides: Record<string, unknown> = {}) => ({
  structured: true,
  profile_code: 'ZUGFERD_EN16931',
  publication: 'READY',
  rule_id: null,
  kinds: ['HYBRID', 'XML'],
  verified_at: new Date().toISOString(),
  delivery_blocker: null,
  recipient_customer_id: 'c-1',
  recipient_email: 'kunde@example.test',
  deliveries: [],
  ...overrides,
})

const delivery = (state: string, ruleId: string | null) => ({
  id: `${state}-${ruleId}`,
  state,
  rule_id: ruleId,
  created_at: new Date().toISOString(),
})

function renderCard(parent: 'invoices' | 'credit-notes' = 'invoices', place: React.ContextType<typeof CardPlaceContext> = 'page') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <CardPlaceContext value={place}>
          <EInvoiceDocumentCard parent={parent} id="d-1" number="RE-1" />
        </CardPlaceContext>
        <EntityActionConfirmHost />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

const posts = () => fetchJsonWithAuth.mock.calls.filter((args) => (args[2] as RequestInit | undefined)?.method === 'POST')

afterEach(() => {
  cleanup()
  fetchJsonWithAuth.mockReset()
  fetchWithAuth.mockReset()
  triggerBlobDownload.mockReset()
  denied.values.clear()
})

describe('EInvoiceDocumentCard (AUT-4300)', () => {
  it.each([
    ['invoices', /\/api\/invoices\/d-1\/e-invoice\/artifacts\//],
    ['credit-notes', /\/api\/credit-notes\/d-1\/e-invoice\/artifacts\//],
  ] as const)('downloads the archived XML and PDF of %s', async (parent, route) => {
    fetchJsonWithAuth.mockResolvedValue(status())
    fetchWithAuth.mockImplementation(async () => new Response('x'))
    renderCard(parent)
    fireEvent.click(await screen.findByRole('button', { name: copy.downloadXml }))
    fireEvent.click(screen.getByRole('button', { name: copy.downloadPdf }))
    await waitFor(() => expect(triggerBlobDownload).toHaveBeenCalledTimes(2))
    expect(fetchWithAuth.mock.calls.map(([url]) => url)).toEqual([
      expect.stringMatching(route),
      expect.stringMatching(route),
    ])
    expect(triggerBlobDownload.mock.calls.map((args) => args[1])).toEqual(['RE-1.xml', 'RE-1.pdf'])
  })

  it.each([
    ['side', SIDE_ACTION],
    ['page', 'min-h-11'],
  ] as const)('gives every button the size of its place (%s)', async (place, size) => {
    fetchJsonWithAuth.mockRejectedValueOnce(new Error('offline')).mockResolvedValue(status())
    renderCard('credit-notes', place)
    const retry = await screen.findByRole('button', { name: de.actions.retry })
    expect(retry).toHaveClass(size)
    fireEvent.click(retry)
    await screen.findByRole('button', { name: copy.downloadXml })
    for (const name of [copy.downloadXml, copy.downloadPdf, copy.send]) {
      expect(screen.getByRole('button', { name })).toHaveClass(size)
      expect(screen.getByRole('button', { name }).classList.contains('sm:pointer-fine:h-8')).toBe(place === 'side')
    }
  })

  it('sends only after the confirmation and reuses the key when the answer was lost', async () => {
    fetchJsonWithAuth.mockImplementation(async (_url: string, _message: string, init?: RequestInit) => {
      if (init?.method !== 'POST') return status()
      if (posts().length === 1) throw new Error('offline')
      return { id: 'x', state: 'PENDING' }
    })
    renderCard()
    const send = async () => {
      await waitFor(() => expect(screen.getByRole('button', { name: copy.send })).toBeEnabled())
      fireEvent.click(screen.getByRole('button', { name: copy.send }))
      expect(await screen.findByRole('alertdialog')).toHaveTextContent('kunde@example.test')
    }
    const confirm = () => fireEvent.click(screen.getAllByRole('button', { name: copy.send }).at(-1)!)

    await send()
    expect(posts()).toHaveLength(0)
    confirm()
    await waitFor(() => expect(posts()).toHaveLength(1))
    await send()
    confirm()
    await waitFor(() => expect(posts()).toHaveLength(2))

    const sent = posts().map((args) => args[2] as RequestInit)
    expect(JSON.parse(sent[0]!.body as string)).toEqual({ channel: 'EMAIL', recipient_customer_id: 'c-1' })
    const keys = sent.map((init) => (init.headers as Record<string, string>)['Idempotency-Key'])
    expect(keys[0]).toBeTruthy()
    expect(keys[1]).toBe(keys[0])
  })

  it.each([
    ['an unverified document', { publication: 'PENDING', kinds: [] }, copy.blockers.NOT_READY],
    ['a missing approval', { delivery_blocker: 'CHANNEL_APPROVAL_MISSING' }, copy.blockers.CHANNEL_APPROVAL_MISSING],
    ['a customer without address', { recipient_email: null }, copy.blockers.NO_EMAIL],
  ])('disables sending for %s and says why', async (_name, overrides, reason) => {
    fetchJsonWithAuth.mockResolvedValue(status(overrides))
    renderCard()
    expect(await screen.findByRole('button', { name: copy.send })).toBeDisabled()
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent(reason)
  })

  it('shows the state, the rule id, the delivery history and the XRechnung preview hint', async () => {
    fetchJsonWithAuth.mockResolvedValue(
      status({
        profile_code: 'XRECHNUNG_CII_3_0',
        publication: 'QUARANTINED',
        rule_id: 'BR-DE-15',
        kinds: [],
        deliveries: [delivery('REVIEW', 'OUTCOME_UNKNOWN')],
      }),
    )
    renderCard()
    const card = await screen.findByTestId('e-invoice-document')
    expect(card).toHaveTextContent(copy.publication.QUARANTINED)
    expect(card).toHaveTextContent('BR-DE-15')
    expect(card).toHaveTextContent(copy.delivery.REVIEW)
    expect(card).not.toHaveTextContent('OUTCOME_UNKNOWN')
    expect(screen.getByRole('button', { name: copy.previewLabel })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: copy.downloadXml })).not.toBeInTheDocument()
  })

  it('says why a delivery did not leave, without internal codes', async () => {
    fetchJsonWithAuth.mockResolvedValue(
      status({
        publication: 'PENDING',
        rule_id: 'HYBRID_PENDING',
        kinds: [],
        deliveries: [
          delivery('HELD', 'CHANNEL_APPROVAL_MISSING'),
          delivery('HELD', 'REQUESTER_NOT_AUTHORIZED'),
          delivery('FAILED', 'RECIPIENT_REJECTED'),
        ],
      }),
    )
    renderCard()
    const card = await screen.findByTestId('e-invoice-document')
    expect(card).toHaveTextContent(copy.blockers.CHANNEL_APPROVAL_MISSING)
    expect(card).toHaveTextContent(copy.reasons.REQUESTER_NOT_AUTHORIZED)
    expect(card).toHaveTextContent(copy.reasons.PROVIDER)
    expect(card).not.toHaveTextContent(/[A-Z]+_[A-Z]+/)
  })

  it('offers no sending without the send right', async () => {
    denied.values.add('invoice.einvoice.send')
    fetchJsonWithAuth.mockResolvedValue(status())
    renderCard()
    await screen.findByRole('button', { name: copy.downloadXml })
    expect(screen.queryByRole('button', { name: copy.send })).not.toBeInTheDocument()
  })

  it('stays hidden for an ordinary document and offers a retry after a failed load', async () => {
    fetchJsonWithAuth.mockResolvedValue({ structured: false })
    renderCard()
    await waitFor(() => expect(fetchJsonWithAuth).toHaveBeenCalled())
    expect(screen.queryByTestId('e-invoice-document')).not.toBeInTheDocument()
    cleanup()
    fetchJsonWithAuth.mockRejectedValueOnce(new Error('boom')).mockResolvedValue(status())
    renderCard()
    fireEvent.click(await screen.findByRole('button', { name: de.actions.retry }))
    expect(await screen.findByTestId('e-invoice-document')).toBeInTheDocument()
  })
})
