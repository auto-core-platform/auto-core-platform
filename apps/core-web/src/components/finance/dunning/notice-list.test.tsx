import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import { fetchWithAuth } from '@/api/client'
import { EntityActionConfirmHost } from '@/features/actions/action-confirm-host'
import { useMountedPageActions } from '@/features/actions/use-current-record-actions'
import { ensureNamespaceLoaded, i18n } from '@/lib/i18n'
import { DunningNoticeList } from './notice-list'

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

const notice = {
  id: 'n1',
  noticeNumber: 'MA-1',
  customerName: 'Anna Alpin',
  level: 2,
  noticeDate: '2026-02-01',
  total: '105.00',
  status: 'APPROVED',
  sentAt: null,
  sentChannel: null,
  cancelReason: null,
}

const t = (key: string, options?: Record<string, unknown>) => i18n.t(`finance:dunning.${key}` as 'finance:dunning.title', options) as string
const posts = () => vi.mocked(fetchWithAuth).mock.calls.filter(([, init]) => init?.method === 'POST')

function renderList() {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <DunningNoticeList />
      <EntityActionConfirmHost />
    </QueryClientProvider>,
  )
}

describe('DunningNoticeList', () => {
  beforeAll(async () => {
    await ensureNamespaceLoaded('finance')
  })
  beforeEach(() => {
    state.role = 'OWNER'
    vi.mocked(fetchWithAuth).mockReset()
    vi.mocked(fetchWithAuth).mockImplementation(async (url) => {
      const body = String(url).includes('recent=true') ? [notice] : notice
      return { ok: true, status: 200, json: async () => body } as Response
    })
  })

  it('marks a notice as sent with the chosen channel', async () => {
    renderList()
    fireEvent.click(await screen.findByRole('button', { name: t('notices.markSent') }))
    fireEvent.click((await screen.findAllByRole('button', { name: t('notices.markSent') })).at(-1)!)

    await waitFor(() => expect(posts()).toHaveLength(1))
    expect(String(posts()[0][0])).toContain('/notices/n1/send')
    expect(JSON.parse(String(posts()[0][1]?.body))).toEqual({ channel: 'POST' })
  })

  it('cancels only with a reason', async () => {
    renderList()
    fireEvent.click(await screen.findByRole('button', { name: t('notices.cancel') }))
    const dialog = await screen.findByRole('alertdialog')
    const confirm = () => screen.getAllByRole('button', { name: t('notices.cancel') }).at(-1) as HTMLButtonElement
    expect(confirm().disabled).toBe(true)
    fireEvent.change(dialog.querySelector('textarea, input')!, { target: { value: 'Falsch adressiert' } })
    fireEvent.click(confirm())

    await waitFor(() => expect(posts()).toHaveLength(1))
    expect(JSON.parse(String(posts()[0][1]?.body))).toEqual({ reason: 'Falsch adressiert' })
  })

  it('offers accounting the PDF but neither send nor cancel', async () => {
    state.role = 'ACCOUNTING'
    renderList()
    expect(await screen.findByRole('button', { name: t('notices.openPdf') })).toBeTruthy()
    expect(screen.queryByRole('button', { name: t('notices.markSent') })).toBeNull()
    expect(screen.queryByRole('button', { name: t('notices.cancel') })).toBeNull()
  })

  it('offers every notice action in Cmd+K, one child per notice, with the gate of the row', async () => {
    const sent = { ...notice, id: 'n2', noticeNumber: 'MA-2', status: 'SENT' }
    vi.mocked(fetchWithAuth).mockImplementation(async (url) => {
      const body = String(url).includes('recent=true') ? [notice, sent] : notice
      return { ok: true, status: 200, json: async () => body } as Response
    })
    const palette = renderHook(() => useMountedPageActions())
    renderList()
    const entry = (key: string) => palette.result.current.find((item) => item.label === t(key))
    await waitFor(() => expect(entry('notices.cancel')).toBeDefined())
    const numbers = (key: string) => entry(key)?.children?.map((child) => child.label.split(' ')[0])
    expect(numbers('notices.openPdf')).toEqual(['MA-1', 'MA-2'])
    expect(numbers('notices.downloadPdf')).toEqual(['MA-1', 'MA-2'])
    expect(numbers('notices.markSent')).toEqual(['MA-1'])
    expect(numbers('notices.cancel')).toEqual(['MA-1', 'MA-2'])

    act(() => entry('notices.cancel')!.children![1].onSelect())
    const dialog = await screen.findByRole('alertdialog')
    expect(posts()).toHaveLength(0)
    fireEvent.change(dialog.querySelector('textarea, input')!, { target: { value: 'Doppelt' } })
    fireEvent.click(screen.getAllByRole('button', { name: t('notices.cancel') }).at(-1)!)
    await waitFor(() => expect(posts()).toHaveLength(1))
    expect(String(posts()[0][0])).toContain('/notices/n2/cancel')
  })

  it('shows the empty state', async () => {
    vi.mocked(fetchWithAuth).mockResolvedValue({ ok: true, json: async () => [] } as Response)
    renderList()
    expect((await screen.findByText(t('notices.empty'))).textContent).toBe(t('notices.empty'))
    expect(screen.queryAllByTestId('dunning-notice')).toHaveLength(0)
  })
})
