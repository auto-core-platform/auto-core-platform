import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { changeUiLanguage } from '@/lib/i18n'
import { MechanicFindingAdvisorPanel } from './MechanicFindingAdvisorPanel'

const fetchWithAuth = vi.hoisted(() => vi.fn())
vi.mock('@/api/client', () => ({ fetchWithAuth }))

beforeEach(async () => {
  await changeUiLanguage('de')
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

function renderPanel() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MechanicFindingAdvisorPanel orderId='order-1' />
    </QueryClientProvider>,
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
            status: 'PENDING',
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
})
