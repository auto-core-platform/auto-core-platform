import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WorkshopTask } from '@/api/types'
import { changeUiLanguage } from '@/lib/i18n'
import { MechanicFindingAdvisorPanel } from './MechanicFindingAdvisorPanel'

const fetchWithAuth = vi.hoisted(() => vi.fn())
vi.mock('@/api/client', () => ({ fetchWithAuth }))
vi.mock('@/access/use-access', async () => {
  const { accessForRole } = await import('@/access/test-access')
  return { useAccess: () => accessForRole('ADMIN') }
})

beforeEach(async () => {
  await changeUiLanguage('de')
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

const LINES = [
  { type: 'PART', item_no: 'RL-1', description: 'Radlager', quantity: 1, unit_price_cents: 8900 },
  { type: 'LABOR', item_no: 'AW', description: 'Einbau', quantity: 1.5, unit_price_cents: 12800 },
]
const finding = (lines: unknown[]) => ({
  proposal_id: 'p1',
  trace_id: 't1',
  status: 'APPROVED',
  workshop_task_id: 'task-1',
  finding_text: 'Radlager hinten links hat Spiel',
  media: [],
  summary: null,
  proposed_line_items: lines,
  created_at: '2026-08-27T10:00:00.000Z',
})

function renderPanel(tasks?: WorkshopTask[], url = '/workshop/orders/order-1') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <MemoryRouter initialEntries={[url]}>
      <QueryClientProvider client={client}>
        <MechanicFindingAdvisorPanel orderId='order-1' tasks={tasks} />
      </QueryClientProvider>
    </MemoryRouter>,
  )
}

describe('MechanicFindingAdvisorPanel', () => {
  it('shows the finding with its attached photo as an openable link', async () => {
    fetchWithAuth.mockResolvedValue({
      ok: true,
      json: async () => ({
        data: [
          {
            proposal_id: 'p1',
            trace_id: 't1',
            status: 'APPROVED',
            workshop_task_id: 'task-1',
            finding_text: 'Bremsscheibe verschlissen',
            media: [{ id: 'm1', mime_type: 'image/jpeg', caption: null, read_url: 'https://storage.test/m1.jpg' }],
            summary: null,
            created_at: '2026-08-27T10:00:00.000Z',
          },
        ],
      }),
    })

    renderPanel()

    expect(await screen.findByText('Bremsscheibe verschlissen')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'image/jpeg öffnen' })).toHaveAttribute('href', 'https://storage.test/m1.jpg')
  })

  it('keeps a declined finding on the order without offering its lines for adoption', async () => {
    const task = { id: 'task-1', title: 'Radlager', status: 'IN_PROGRESS', lineItems: [], lineItemsVersion: 1 } as unknown as WorkshopTask
    const serve = (status: string) =>
      fetchWithAuth.mockResolvedValue({ ok: true, json: async () => ({ data: [{ ...finding(LINES), status }] }) })
    // The same finding when accepted offers the adoption, so the absence below means something.
    serve('APPROVED')
    renderPanel([task])
    expect(await screen.findByRole('button', { name: /übernehmen/i })).toBeInTheDocument()
    cleanup()

    serve('REJECTED')
    renderPanel([task])
    expect(await screen.findByText('Radlager hinten links hat Spiel')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /übernehmen/i })).not.toBeInTheDocument()
  })

  it('leaves open findings to the banner at the top of the order', async () => {
    fetchWithAuth.mockResolvedValue({
      ok: true,
      json: async () => ({ data: [{ ...finding([]), status: 'PENDING', finding_text: 'Noch offen' }, finding([])] }),
    })
    renderPanel()
    await screen.findByText('Radlager hinten links hat Spiel')
    expect(screen.queryByText('Noch offen')).not.toBeInTheDocument()
  })

  it('lists the proposed lines with quantity, price and net total', async () => {
    fetchWithAuth.mockResolvedValue({ ok: true, json: async () => ({ data: [finding(LINES)] }) })
    renderPanel()
    const lines = await screen.findByTestId('mechanic-finding-lines-p1')
    expect(lines).toHaveTextContent('1 × Radlager')
    expect(lines).toHaveTextContent('1,5 × Einbau')
    expect(lines).toHaveTextContent('281,00')
  })

  it('shows no lines block for a finding without proposed lines', async () => {
    fetchWithAuth.mockResolvedValue({ ok: true, json: async () => ({ data: [finding([])] }) })
    renderPanel()
    await screen.findByText('Radlager hinten links hat Spiel')
    expect(screen.queryByTestId('mechanic-finding-lines-p1')).not.toBeInTheDocument()
  })

  it('renders nothing when the findings cannot be loaded', async () => {
    fetchWithAuth.mockResolvedValue({ ok: false, status: 500, json: async () => ({}), text: async () => '' })
    renderPanel()
    await waitFor(() => expect(fetchWithAuth).toHaveBeenCalledWith('/api/workshop/orders/order-1/mechanic-findings'))
    expect(screen.queryByTestId('mechanic-finding-advisor-panel')).not.toBeInTheDocument()
  })
})

describe('MechanicFindingAdvisorPanel accepted finding (AUT-4825)', () => {
  const NEW_TASK = { id: 'task-new', title: 'Radlager hinten links hat Spiel', lineItems: [] } as unknown as WorkshopTask
  const serve = (over: Record<string, unknown>) =>
    fetchWithAuth.mockResolvedValue({ ok: true, json: async () => ({ data: [{ ...finding([]), ...over }] }) })

  it.each([
    ['de' as const, 'APPROVED', 'Übernommen', 'Zur Aufgabe'],
    ['de' as const, 'EXECUTED', 'Übernommen', 'Zur Aufgabe'],
    ['en' as const, 'EXECUTED', 'Accepted', 'Go to task'],
  ])('shows it in %s with status %s as "%s" with a link to its task', async (language, status, label, link) => {
    await changeUiLanguage(language)
    serve({ status, created_task_id: 'task-new' })
    renderPanel([NEW_TASK])
    const article = within(await screen.findByTestId('mechanic-finding-p1'))
    expect(article.getByText(label)).toBeInTheDocument()
    expect(article.getByRole('link', { name: link })).toHaveAttribute('href', '/workshop/orders/order-1?focusTask=task-new')
  })

  it('has no link when the task is not on the order any more', async () => {
    serve({ status: 'EXECUTED', created_task_id: 'task-new' })
    renderPanel([])
    const article = within(await screen.findByTestId('mechanic-finding-p1'))
    expect(article.getByText('Übernommen')).toBeInTheDocument()
    expect(article.queryByRole('link')).not.toBeInTheDocument()
  })

  it('keeps the status of a declined finding', async () => {
    serve({ status: 'REJECTED' })
    renderPanel([])
    const article = within(await screen.findByTestId('mechanic-finding-p1'))
    expect(article.getByText('Abgelehnt')).toBeInTheDocument()
    expect(article.queryByText('Übernommen')).not.toBeInTheDocument()
  })

  it('scrolls to the finding that the URL names', async () => {
    const original = Element.prototype.scrollIntoView
    const scroll = vi.fn()
    Element.prototype.scrollIntoView = scroll
    serve({ status: 'EXECUTED' })
    renderPanel([], '/workshop/orders/order-1#mechanic-finding-p1')
    const article = await screen.findByTestId('mechanic-finding-p1')
    await waitFor(() => expect(scroll.mock.contexts).toEqual([article]))
    Element.prototype.scrollIntoView = original
  })
})

describe('MechanicFindingAdvisorPanel job photos (AUT-4463)', () => {
  const media = (id: string, sent: boolean) => ({
    id,
    workshop_task_id: 'task-1',
    mime_type: 'image/jpeg',
    caption: null,
    read_url: `https://storage.test/${id}.jpg`,
    sent_as_finding: sent,
  })

  it('shows all photos without any finding and marks only the unsent one', async () => {
    fetchWithAuth.mockResolvedValue({
      ok: true,
      json: async () => ({ data: [], job_media: [media('m1', true), media('m2', false)] }),
    })
    renderPanel()
    expect(await screen.findByRole('link', { name: 'Datei 1' })).toHaveAttribute('href', 'https://storage.test/m1.jpg')
    expect(screen.getByRole('link', { name: 'Datei 2' })).toBeInTheDocument()
    expect(screen.getAllByText('Nicht gesendet')).toHaveLength(1)
  })

  it('stays hidden with neither findings nor photos', async () => {
    fetchWithAuth.mockResolvedValue({ ok: true, json: async () => ({ data: [], job_media: [] }) })
    const { container } = renderPanel()
    await waitFor(() => expect(fetchWithAuth).toHaveBeenCalled())
    expect(container).toBeEmptyDOMElement()
  })

  it('says that loading failed instead of looking like there are no photos', async () => {
    fetchWithAuth.mockResolvedValue({ ok: false, status: 500, json: async () => ({}) })
    renderPanel()
    expect(await screen.findByRole('status')).toHaveTextContent('nicht geladen')
  })
})
