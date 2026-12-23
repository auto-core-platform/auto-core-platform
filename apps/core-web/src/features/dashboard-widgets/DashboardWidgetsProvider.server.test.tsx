import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import { fetchWithAuth } from '@/api/client'
import { resolveWidgetRequest } from './data-source-registry'
import { DashboardWidgetsProvider, useDashboardWidgets } from './DashboardWidgetsProvider'

vi.mock('@/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/client')>()),
  fetchWithAuth: vi.fn(),
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), message: vi.fn() } }))

type Stored = {
  id: string
  name: string
  sourceKey: string
  sourceLabel: string
  href: string
  displayType: 'list'
  createdAt: string
}

const LEGACY_KEY = 'acp:dashboard-widgets:user-1'

function widget(id: string, name: string): Stored {
  return {
    id,
    name,
    sourceKey: 'workshop-orders',
    sourceLabel: 'Werkstattaufträge',
    href: '/workshop/orders',
    displayType: 'list',
    createdAt: '2026-11-01T10:00:00.000Z',
  }
}

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    text: async () => (body === undefined ? '' : JSON.stringify(body)),
    headers: { get: () => null },
  } as unknown as Response
}

/** In-memory server: widgets per tenant, the way the API scopes them. */
function installServer(initial: Record<string, Stored[]>, options: { importFails?: boolean } = {}) {
  const byTenant = new Map(Object.entries(initial))
  let activeTenant = 'tenant-a'
  const calls: Array<{ method: string; url: string; body?: unknown }> = []
  vi.mocked(fetchWithAuth).mockImplementation(async (input, init) => {
    const url = String(input)
    const method = init?.method ?? 'GET'
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined
    calls.push({ method, url, body })
    const list = byTenant.get(activeTenant) ?? []
    if (method === 'GET') return jsonResponse({ data: list })
    if (method === 'PATCH') {
      byTenant.set(activeTenant, list.map((w) => (url.endsWith(w.id) ? { ...w, ...body } : w)))
      return jsonResponse(body)
    }
    if (method === 'POST' && url.endsWith('/swap')) return jsonResponse(undefined, 204)
    if (method === 'POST' && url.endsWith('/import')) {
      if (options.importFails) return jsonResponse({ statusCode: 500 }, 500)
      byTenant.set(activeTenant, [...list, ...body.widgets.map((w: Stored, i: number) => ({ ...w, id: `imp-${i}` }))])
      return jsonResponse({ imported: body.widgets.length, skipped: 0 })
    }
    if (method === 'POST') {
      byTenant.set(activeTenant, [{ ...body, createdAt: '2026-12-01T10:00:00.000Z' }, ...list])
      return jsonResponse(body, 201)
    }
    byTenant.set(
      activeTenant,
      list.filter((w) => !url.endsWith(w.id)),
    )
    return jsonResponse(undefined, 204)
  })
  return { calls, setTenant: (id: string) => (activeTenant = id) }
}

function Probe({ load = true }: { load?: boolean }) {
  const { widgets, addWidget, removeWidget, updateWidget, swapWidgets, restoreWidget, replaceWidgets, isLoading, isError } = useDashboardWidgets({ load })
  return (
    <div>
      <span data-testid="state">{isLoading ? 'loading' : isError ? 'error' : 'ready'}</span>
      <ul>
        {widgets.map((w) => (
          <li key={w.id}>
            {w.name}
            <output data-testid={`href-${w.id}`}>{w.href}</output>
            <button type="button" onClick={() => removeWidget(w.id)}>{`remove ${w.name}`}</button>
            <button type="button" onClick={() => updateWidget(w.id, { name: 'Umbenannt', displayType: 'donut', groupByField: 'status' })}>{`edit ${w.name}`}</button>
            <button type="button" onClick={() => updateWidget(w.id, { name: 'Fertig zur Abholung', displayType: 'metric' })}>{`save ${w.name}`}</button>
            <button type="button" onClick={() => swapWidgets(w.id, widgets.find((o) => o.id !== w.id)?.id ?? w.id)}>{`swap ${w.name}`}</button>
          </li>
        ))}
      </ul>
      <button type="button" onClick={() => void replaceWidgets([widget('w7', 'Vorlage')], false, 'Zurücksetzen fehlgeschlagen.')}>
        replace
      </button>
      <button type="button" onClick={() => restoreWidget(widget('w9', 'Zurück'), 0)}>
        restore
      </button>
      <button
        type="button"
        onClick={() =>
          addWidget({
            name: 'Neu',
            sourceKey: 'workshop-orders',
            sourceLabel: 'Werkstattaufträge',
            href: '/workshop/orders',
            displayType: 'list',
          })
        }
      >
        add
      </button>
    </div>
  )
}

function renderProvider(
  tenantId: string | null,
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } }),
  load = true,
) {
  const tree = (id: string | null) => (
    <QueryClientProvider client={client}>
      <DashboardWidgetsProvider userKey="user-1" tenantId={id}>
        <Probe load={load} />
      </DashboardWidgetsProvider>
    </QueryClientProvider>
  )
  const view = render(tree(tenantId))
  return { ...view, switchTenant: (id: string | null) => view.rerender(tree(id)) }
}

describe('DashboardWidgetsProvider on the server (AUT-1256)', () => {
  beforeEach(() => {
    window.localStorage.clear()
    vi.clearAllMocks()
  })
  afterEach(() => cleanup())

  it('shows the widgets of the account on a device with empty browser storage', async () => {
    installServer({ 'tenant-a': [widget('w1', 'Offene Aufträge')] })
    renderProvider('tenant-a')

    expect(await screen.findByText('Offene Aufträge')).toBeTruthy()
    expect(window.localStorage.getItem(LEGACY_KEY)).toBeNull()
  })

  it('shows only the widgets of the active tenant after a tenant switch', async () => {
    const server = installServer({
      'tenant-a': [widget('w1', 'Widget A')],
      'tenant-b': [widget('w2', 'Widget B')],
    })
    const { switchTenant } = renderProvider('tenant-a')
    expect(await screen.findByText('Widget A')).toBeTruthy()

    server.setTenant('tenant-b')
    switchTenant('tenant-b')

    expect(await screen.findByText('Widget B')).toBeTruthy()
    expect(screen.queryByText('Widget A')).toBeNull()
  })

  it('saves a new widget on the server and removes it again', async () => {
    const server = installServer({ 'tenant-a': [] })
    renderProvider('tenant-a')
    await waitFor(() => expect(screen.getByTestId('state').textContent).toBe('ready'))

    fireEvent.click(screen.getByText('add'))
    expect(await screen.findByText('Neu')).toBeTruthy()
    await waitFor(() => expect(server.calls.some((c) => c.method === 'POST')).toBe(true))
    const post = server.calls.find((c) => c.method === 'POST')
    expect(post?.url).toBe('/api/dashboard-widgets')
    expect(post?.body).toMatchObject({ name: 'Neu', sourceKey: 'workshop-orders', displayType: 'list' })
    expect(post?.body).not.toHaveProperty('createdAt')

    fireEvent.click(screen.getByText('remove Neu'))
    await waitFor(() => expect(screen.queryByText('Neu')).toBeNull())
    await waitFor(() => expect(server.calls.some((c) => c.method === 'DELETE')).toBe(true))
  })

  it('edits a widget with PATCH on its own id and never through the import', async () => {
    const server = installServer({ 'tenant-a': [widget('w1', 'Erstes'), widget('w2', 'Zweites')] })
    renderProvider('tenant-a')
    expect(await screen.findByText('Erstes')).toBeTruthy()

    fireEvent.click(screen.getByText('edit Erstes'))

    expect(await screen.findByText('Umbenannt')).toBeTruthy()
    await waitFor(() => expect(server.calls.some((c) => c.method === 'PATCH')).toBe(true))
    const patch = server.calls.find((c) => c.method === 'PATCH')
    expect(patch?.url).toBe('/api/dashboard-widgets/w1')
    expect(patch?.body).toMatchObject({ name: 'Umbenannt', displayType: 'donut', groupByField: 'status' })
    expect(server.calls.some((c) => c.method === 'DELETE' || c.url.endsWith('/import'))).toBe(false)
  })

  const outdatedReady = (name: string) => ({ ...widget('w1', name), href: '/workshop/orders?filter_statuses=COMPLETED' })
  const readyForPickup = () =>
    new URL(resolveWidgetRequest(screen.getByTestId('href-w1').textContent ?? '')?.apiUrl ?? '', 'http://localhost').searchParams.get('readyForPickup')

  it.each(['workshopReady', 'Fertig zur Abholung', 'Ready for pickup'])(
    'WHEN the outdated default "%s" is edited and saved THEN it still asks for cars ready for pickup (AUT-2849)',
    async (name) => {
      const server = installServer({ 'tenant-a': [outdatedReady(name)] })
      renderProvider('tenant-a')
      expect(await screen.findByText(name)).toBeTruthy()

      fireEvent.click(screen.getByText(`save ${name}`))

      await waitFor(() => expect(server.calls.filter((c) => c.method === 'GET')).toHaveLength(2))
      expect(screen.getByText('Fertig zur Abholung')).toBeTruthy()
      expect(readyForPickup()).toBe('true')
    },
  )

  it('WHEN an outdated default without a tenant is renamed THEN the browser keeps the pickup link (AUT-2849)', async () => {
    window.localStorage.setItem(LEGACY_KEY, JSON.stringify([outdatedReady('workshopReady')]))
    installServer({})
    renderProvider(null)

    fireEvent.click(await screen.findByText('edit workshopReady'))

    expect(await screen.findByText('Umbenannt')).toBeTruthy()
    expect(readyForPickup()).toBe('true')
    expect(window.localStorage.getItem(LEGACY_KEY)).toContain('filter_status=pickup')
  })

  it('moves a widget with one swap request and rolls the order back when it fails', async () => {
    const server = installServer({ 'tenant-a': [widget('w1', 'Erstes'), widget('w2', 'Zweites')] })
    renderProvider('tenant-a')
    expect(await screen.findByText('Erstes')).toBeTruthy()

    fireEvent.click(screen.getByText('swap Zweites'))

    await waitFor(() => expect(server.calls.some((c) => c.url === '/api/dashboard-widgets/swap')).toBe(true))
    expect(server.calls.find((c) => c.url === '/api/dashboard-widgets/swap')?.body).toEqual({ firstId: 'w2', secondId: 'w1' })
    expect(server.calls.some((c) => c.method === 'DELETE' || c.url.endsWith('/import'))).toBe(false)

    vi.mocked(fetchWithAuth).mockImplementation(async (input) =>
      String(input).endsWith('/swap') ? jsonResponse({ statusCode: 500 }, 500) : jsonResponse({ data: [widget('w1', 'Erstes'), widget('w2', 'Zweites')] }),
    )
    fireEvent.click(screen.getByText('swap Erstes'))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Ein unerwarteter Fehler ist aufgetreten. Bitte versuchen Sie es erneut.'))
  })

  it('replaces the whole list with one request, without creation times (AUT-2854)', async () => {
    const server = installServer({ 'tenant-a': [widget('w1', 'Erstes')] })
    renderProvider('tenant-a')
    expect(await screen.findByText('Erstes')).toBeTruthy()

    fireEvent.click(screen.getByText('replace'))

    await waitFor(() => expect(server.calls.some((c) => c.url === '/api/dashboard-widgets/replace')).toBe(true))
    const sent: Partial<Stored> = widget('w7', 'Vorlage')
    delete sent.createdAt
    expect(server.calls.find((c) => c.url === '/api/dashboard-widgets/replace')?.body).toEqual({ widgets: [sent] })
    expect(server.calls.some((c) => c.method === 'DELETE')).toBe(false)
  })

  it('keeps the old list and reports it when the replacement fails (AUT-2854)', async () => {
    installServer({ 'tenant-a': [widget('w1', 'Erstes')] })
    renderProvider('tenant-a')
    expect(await screen.findByText('Erstes')).toBeTruthy()
    vi.mocked(fetchWithAuth).mockImplementation(async (input) =>
      String(input).endsWith('/replace') ? jsonResponse({ statusCode: 500 }, 500) : jsonResponse({ data: [widget('w1', 'Erstes')] }),
    )

    fireEvent.click(screen.getByText('replace'))

    await waitFor(() => expect(toast.error).toHaveBeenCalled())
    expect(screen.getByText('Erstes')).toBeTruthy()
    expect(screen.queryByText('Vorlage')).toBeNull()
  })

  it('restores a removed widget through create with its id and original position', async () => {
    const server = installServer({ 'tenant-a': [widget('w1', 'Erstes')] })
    renderProvider('tenant-a')
    expect(await screen.findByText('Erstes')).toBeTruthy()

    fireEvent.click(screen.getByText('restore'))

    await waitFor(() => expect(server.calls.some((c) => c.method === 'POST')).toBe(true))
    const post = server.calls.find((c) => c.method === 'POST')
    expect(post?.url).toBe('/api/dashboard-widgets')
    expect(post?.body).toMatchObject({ id: 'w9', name: 'Zurück', createdAt: '2026-11-01T10:00:00.000Z' })
    expect(server.calls.some((c) => c.url.endsWith('/import'))).toBe(false)
  })

  it('takes over the widgets of this browser once and clears the local copy', async () => {
    window.localStorage.setItem(LEGACY_KEY, JSON.stringify([widget('old-1', 'Lokal')]))
    const server = installServer({ 'tenant-a': [] })
    renderProvider('tenant-a')

    expect(await screen.findByText('Lokal')).toBeTruthy()
    const importCall = server.calls.find((c) => c.url.endsWith('/import'))
    expect(importCall?.body).toMatchObject({ widgets: [{ name: 'Lokal', createdAt: '2026-11-01T10:00:00.000Z' }] })
    expect(importCall?.body).not.toHaveProperty('widgets.0.id')
    expect(window.localStorage.getItem(LEGACY_KEY)).toBeNull()
    expect(toast.success).toHaveBeenCalledWith('1 Widget übernommen')
  })

  it('also takes over the widgets of a second device when the server already holds widgets', async () => {
    window.localStorage.setItem(LEGACY_KEY, JSON.stringify([widget('old-1', 'Nur hier')]))
    const server = installServer({ 'tenant-a': [widget('w1', 'Vom Server')] })
    renderProvider('tenant-a')

    expect(await screen.findByText('Nur hier')).toBeTruthy()
    expect(await screen.findByText('Vom Server')).toBeTruthy()
    expect(server.calls.filter((c) => c.url.endsWith('/import'))).toHaveLength(1)
    expect(window.localStorage.getItem(LEGACY_KEY)).toBeNull()
  })

  it('keeps the local copy when the import fails', async () => {
    window.localStorage.setItem(LEGACY_KEY, JSON.stringify([widget('old-1', 'Lokal')]))
    installServer({ 'tenant-a': [] }, { importFails: true })
    renderProvider('tenant-a')
    await waitFor(() => expect(screen.getByTestId('state').textContent).toBe('ready'))

    await waitFor(() => expect(vi.mocked(fetchWithAuth).mock.calls.some(([url]) => String(url).endsWith('/import'))).toBe(true))
    expect(window.localStorage.getItem(LEGACY_KEY)).toContain('Lokal')
    expect(toast.success).not.toHaveBeenCalled()
  })

  it('rolls a widget back and shows the translated limit error when the server refuses it', async () => {
    installServer({ 'tenant-a': [] })
    renderProvider('tenant-a')
    await waitFor(() => expect(screen.getByTestId('state').textContent).toBe('ready'))
    vi.mocked(fetchWithAuth).mockImplementation(async (_input, init) => {
      if (init?.method === 'POST') return jsonResponse({ code: 'DASHBOARD_WIDGET_LIMIT', statusCode: 422 }, 422)
      return jsonResponse({ data: [] })
    })

    fireEvent.click(screen.getByText('add'))

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Maximale Anzahl an Dashboard-Widgets erreicht.'))
    expect(screen.queryByText('Neu')).toBeNull()
  })

  it('reports a failed load as error state and keeps the list empty', async () => {
    vi.mocked(fetchWithAuth).mockResolvedValue(jsonResponse({ statusCode: 500 }, 500))
    renderProvider('tenant-a')

    await waitFor(() => expect(screen.getByTestId('state').textContent).toBe('error'))
    expect(screen.queryByRole('listitem')).toBeNull()
  })

  it('an add-only consumer (list toolbar) saves the widget without requesting the list', async () => {
    const server = installServer({ 'tenant-a': [] })
    renderProvider('tenant-a', undefined, false)

    fireEvent.click(screen.getByText('add'))

    await waitFor(() => expect(server.calls.some((c) => c.method === 'POST')).toBe(true))
    expect(server.calls.filter((c) => c.method === 'GET' && c.url === '/api/dashboard-widgets')).toHaveLength(0)
  })

  it('stays on this device without an active tenant and never calls the API', async () => {
    renderProvider(null)
    fireEvent.click(screen.getByText('add'))

    expect(await screen.findByText('Neu')).toBeTruthy()
    expect(fetchWithAuth).not.toHaveBeenCalled()
    expect(window.localStorage.getItem(LEGACY_KEY)).toContain('Neu')
  })
})
