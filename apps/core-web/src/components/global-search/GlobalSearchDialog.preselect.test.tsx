import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import type { SearchGroup } from '@/api/search'
import * as clientApi from '@/api/client'
import { GlobalSearchDialog } from './GlobalSearchDialog'

vi.mock('@/api/client', () => ({ fetchWithAuth: vi.fn() }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole('OWNER') }))
vi.mock('@/api/auth-session', () => ({
  useAuthSession: () => ({
    data: { userId: 'u1', activeTenant: { id: 't1' }, activeSiteId: null, platformRole: null },
  }),
  selectEffectiveCapabilities: () => [],
}))
vi.mock('@/api/sites', () => ({ useMySites: () => ({ data: [] }) }))
vi.mock('@/lib/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/i18n')>()),
  useLazyNamespaceBundleReady: () => ({ status: 'ready', retry: () => undefined }),
}))
vi.mock('./use-global-search-palette-context', () => ({
  useGlobalSearchPaletteContext: () => ({ contextSection: null, intakePrefill: null, location: null }),
}))
vi.mock('@/features/saved-views/use-saved-view-actions', () => ({
  useSavedViewActions: () => ({ savedViews: [], actions: {}, context: {}, isOfflineError: () => false }),
}))
vi.mock('@/features/actions/selection-palette-store', () => ({ useSelectionPaletteSection: () => null }))
vi.mock('@/app/route-chunk-prefetch', () => ({
  prefetchMainListRoute: () => undefined,
  prefetchPermittedMainListRoutes: () => undefined,
}))

const group = (type: SearchGroup['type'], id: string, title: string): SearchGroup => ({
  type,
  results: [{ type, id, title, subtitle: null, href: `/x/${id}`, score: 1 }],
})
const toLine = (g: SearchGroup) => new TextEncoder().encode(`${JSON.stringify(g)}\n`)

describe('GlobalSearchDialog streamed pre-selection (AUT-2615)', () => {
  afterEach(cleanup)

  it('keeps the first row selected while groups stream in reverse registry order', async () => {
    let stream!: ReadableStreamDefaultController<Uint8Array>
    vi.mocked(clientApi.fetchWithAuth).mockResolvedValue(
      new Response(new ReadableStream<Uint8Array>({ start: (c) => { stream = c } })),
    )
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <GlobalSearchDialog open onOpenChange={() => undefined} />
        </MemoryRouter>
      </QueryClientProvider>,
    )
    const selected = () => document.querySelector('[cmdk-item][aria-selected="true"]')?.textContent ?? ''
    fireEvent.change(await screen.findByRole('combobox'), { target: { value: 'QA24' } })
    await waitFor(() => expect(clientApi.fetchWithAuth).toHaveBeenCalled())

    act(() => stream.enqueue(toLine(group('workshop_order', 'w1', 'QA24 Auftrag'))))
    await waitFor(() => expect(selected()).toContain('QA24 Auftrag'))
    act(() => stream.enqueue(toLine(group('vehicle', 'v1', 'QA24 Fahrzeug'))))
    await waitFor(() => expect(screen.getByText('QA24 Fahrzeug')).toBeInTheDocument())
    expect(selected()).toContain('QA24 Fahrzeug')
    act(() => stream.enqueue(toLine(group('customer', 'c1', 'QA24 Kunde'))))
    await waitFor(() => expect(screen.getByText('QA24 Kunde')).toBeInTheDocument())
    expect(selected()).toContain('QA24 Kunde')
    act(() => stream.close())
  })
})
