import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import { accessForRole } from '@/access/test-access'
import { useCustomerCommunicationPreferences } from '@/api/customer-consent'
import { fetchJsonWithAuth } from '@/api/api-error'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { ConsentGrantDialog } from './consent-grant-dialog'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole('OWNER') }))
vi.mock('@/api/api-error', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/api-error')>()),
  fetchJsonWithAuth: vi.fn(),
}))

/** The dialog with the real consent queries and mutation; only the transport is faked. */
function Harness({ onOpenChange }: { onOpenChange: (open: boolean) => void }) {
  const { data } = useCustomerCommunicationPreferences('cust-1', 'le-1')
  return (
    <>
      <span data-testid='revision'>{data?.revision}</span>
      <ConsentGrantDialog open onOpenChange={onOpenChange} customerId='cust-1' contact={{ email: 'a@example.com', phone: null }} preferences={data} />
    </>
  )
}

describe('consent grant retry after a failed save (AUT-2832)', () => {
  afterEach(() => {
    cleanup()
    vi.mocked(fetchJsonWithAuth).mockReset()
    vi.mocked(toast.error).mockClear()
    vi.mocked(toast.success).mockClear()
  })

  it('WHEN the first save meets a newer revision THEN the preferences reload and the second save sends it and succeeds', async () => {
    await ensureNamespaceLoaded('customers')
    let revision = 4
    const saves: Array<{ expected_revision: number; idempotency_key: string }> = []
    vi.mocked(fetchJsonWithAuth).mockImplementation(async (url, _message, init) => {
      if (String(url).includes('/consent-texts')) {
        return { templateVersionId: 'tv-1', textVersion: 'v1', texts: [{ purpose: 'NEWSLETTER', channel: 'EMAIL', text: 'Ja' }] }
      }
      if (String(url).includes('/consent-grants')) {
        saves.push(JSON.parse(String(init?.body)))
        if (saves.length === 1) {
          revision = 5
          throw new Error('Stale communication state revision.')
        }
        return { revision: revision + 1, recorded: 1 }
      }
      return { customer_id: 'cust-1', controller_legal_entity_id: 'le-1', revision, processing_status: 'ACTIVE', preferences: [] }
    })
    const onOpenChange = vi.fn()
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 300_000 } } })}>
        <MemoryRouter>
          <Harness onOpenChange={onOpenChange} />
        </MemoryRouter>
      </QueryClientProvider>,
    )

    fireEvent.click(await screen.findByRole('checkbox', { name: 'Newsletter · E-Mail' }))
    const confirm = screen.getByRole('button', { name: 'Bestätigen und speichern' })
    fireEvent.click(confirm)
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(screen.getByTestId('revision')).toHaveTextContent('5'))
    await waitFor(() => expect(confirm).toBeEnabled())

    fireEvent.click(confirm)
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Einwilligung gespeichert'))
    expect(saves.map((save) => save.expected_revision)).toEqual([4, 5])
    expect(saves[1].idempotency_key).toBe(saves[0].idempotency_key)
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })
})
