import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import { fetchWithAuth } from '@/api/client'
import { ensureNamespaceLoaded, i18n } from '@/lib/i18n'
import { DunningRecordSection } from './record-section'

const state = vi.hoisted(() => ({ enabled: true }))

vi.mock('@/access/use-access', async () => {
  const { accessForRole } = await import('@/access/test-access')
  return { useAccess: () => accessForRole('ACCOUNTING') }
})
vi.mock('@/api/auth-session', () => ({ useAuthSession: () => ({ data: { dunningEnabled: state.enabled } }) }))
vi.mock('@/auth/use-scope-context-digest', () => ({ useScopeContextDigest: () => 'test' }))
vi.mock('@/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/client')>()),
  fetchWithAuth: vi.fn(),
}))

const t = (key: string) => i18n.t(`finance:dunning.${key}` as 'finance:dunning.title') as string

function renderSection() {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <DunningRecordSection kind='invoice' id='inv-1' />
    </QueryClientProvider>,
  )
}

describe('DunningRecordSection', () => {
  beforeAll(async () => {
    await ensureNamespaceLoaded('finance')
  })
  beforeEach(() => {
    state.enabled = true
    vi.mocked(fetchWithAuth).mockReset()
    vi.mocked(fetchWithAuth).mockImplementation(async (url, init) => {
      const path = String(url)
      const body = path.includes('/notices')
        ? []
        : { blocked: init?.method === 'PUT', reason: init?.method === 'PUT' ? 'COMPLAINT' : null, blockUntil: null }
      return { ok: true, status: 200, json: async () => body } as Response
    })
  })

  it('renders nothing and requests nothing while dunning is off', () => {
    state.enabled = false
    const { container } = renderSection()
    expect(container.textContent).toBe('')
    expect(fetchWithAuth).not.toHaveBeenCalled()
  })

  it('lets accounting set a block from the invoice and shows the empty history', async () => {
    renderSection()
    expect(await screen.findByText(t('notices.empty'))).toBeTruthy()
    fireEvent.click(await screen.findByRole('button', { name: t('block.set') }))
    fireEvent.click((await screen.findAllByRole('button', { name: t('block.set') })).at(-1)!)

    await waitFor(() =>
      expect(vi.mocked(fetchWithAuth).mock.calls.some(([, init]) => init?.method === 'PUT')).toBe(true),
    )
    const put = vi.mocked(fetchWithAuth).mock.calls.find(([, init]) => init?.method === 'PUT')!
    expect(String(put[0])).toContain('/invoices/inv-1/block')
    expect(JSON.parse(String(put[1]?.body))).toEqual({ reason: 'COMPLAINT', blockUntil: null })
  })
})
