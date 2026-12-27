import { cleanup, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { FixtureRole } from '@/access/role-permissions'
import { accessForRole } from '@/access/test-access'
import { getSelectionPaletteSections } from '@/features/actions/selection-palette-store'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { changeUiLanguage, ensureNamespaceLoaded } from '@/lib/i18n'
import { registerGermanUiForTests } from '@/test/german-ui'
import { InventoryInactiveToggle, useShowInactiveParts } from '@/pages/inventory-inactive-filter'
import { InventoryLifecycleActions } from './InventoryLifecycleActions'
import { InventoryLifecycleDialog } from './InventoryLifecycleDialog'
import { PartStatusBadge } from './PartStatusBadge'
import { SkuExistsHint } from './SkuExistsHint'
import { useInventoryRowLifecycle } from './useInventoryRowLifecycle'

registerGermanUiForTests()
beforeEach(() => ensureNamespaceLoaded('inventory'))

const { role, fetchWithAuth } = vi.hoisted(() => ({
  role: { current: 'ADMIN' as FixtureRole },
  fetchWithAuth: vi.fn(),
}))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(role.current) }))
vi.mock('@/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/client')>()),
  fetchWithAuth,
}))

const facts = { inactive: false, stock: 4, reserved: 1, openOrders: 2, openOrderQuantity: 6 }
const reply = (status: number, body?: unknown) =>
  new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

beforeEach(() => {
  role.current = 'ADMIN'
  fetchWithAuth.mockImplementation((url: string) => Promise.resolve(url.endsWith('/lifecycle') ? reply(200, facts) : reply(204)))
})
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

function Location() {
  return <output data-testid="location">{useLocation().pathname + useLocation().search}</output>
}

function wrap(ui: ReactNode, entry = '/inventory/item-1/ledger') {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[entry]}>
        <Routes>
          <Route path="*" element={<>{ui}<Location /></>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

const item = { id: 'item-1', sku: 'BRK-001' }
const writes = () => fetchWithAuth.mock.calls.filter(([, init]) => init?.method)

describe('InventoryLifecycleDialog (AUT-3143)', () => {
  it('WHEN deactivating THEN it names stock, reservations and open orders and posts on confirm', async () => {
    const onClose = vi.fn()
    wrap(<InventoryLifecycleDialog item={item} change="deactivate" onClose={onClose} />)
    const dialog = screen.getByRole('alertdialog', { name: 'BRK-001 stilllegen?' })
    expect(await within(dialog).findByText('2 (6)')).toBeInTheDocument()
    expect(dialog).toHaveTextContent('Restbestand4Reserviert1Offene Bestellungen2 (6)')
    expect(writes()).toEqual([])

    fireEvent.click(within(dialog).getByRole('button', { name: 'Stilllegen' }))
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(writes()).toEqual([['/api/inventory/item-1/deactivate', { method: 'POST' }]])
  })

  it('WHEN the stock figures cannot be read THEN it says so', async () => {
    fetchWithAuth.mockResolvedValue(reply(500, { message: 'boom' }))
    wrap(<InventoryLifecycleDialog item={item} change="deactivate" onClose={vi.fn()} />)
    expect(await screen.findByText('Bestandsdaten nicht geladen.')).toBeInTheDocument()
  })

  it.each([
    ['de', 'Löschen'] as const,
    ['en', 'Delete'] as const,
  ])('WHEN a delete is refused (%s) THEN the dialog stays with the translated reason', async (language, button) => {
    await changeUiLanguage(language)
    fetchWithAuth.mockResolvedValue(reply(409, { code: 'CATALOG_ITEM_IN_USE', message: 'in use' }))
    const onClose = vi.fn()
    wrap(<InventoryLifecycleDialog item={item} change="delete" onClose={onClose} />)
    fireEvent.click(screen.getByRole('button', { name: button }))
    const errors = (await import(`../../../../../locales/${language}/errors.json`)).default as { codes: Record<string, string> }
    expect(await screen.findByRole('alert')).toHaveTextContent(errors.codes.CATALOG_ITEM_IN_USE)
    expect(onClose).not.toHaveBeenCalled()
  })
})

describe('article page actions (AUT-3143)', () => {
  it('WHEN a part is deleted THEN the page returns to the list', async () => {
    wrap(<InventoryLifecycleActions item={item} listPath="/inventory" />)
    fireEvent.click(screen.getByRole('button', { name: 'Löschen' }))
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Löschen' }))
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent(/^\/inventory$/))
    expect(writes()).toEqual([['/api/inventory/item-1', { method: 'DELETE' }]])
  })

  it('WHEN the part is deactivated THEN page and Strg+K offer Aktivieren instead of Stilllegen', () => {
    wrap(<InventoryLifecycleActions item={{ ...item, inactive: true }} listPath="/inventory" />)
    expect(screen.getByRole('button', { name: 'Aktivieren' })).toHaveAttribute('data-action-id', ENTITY_ACTION_IDS.inventoryItemReactivate)
    expect(screen.queryByRole('button', { name: 'Stilllegen' })).toBeNull()
    const ids = getSelectionPaletteSections().flatMap((section) => section.items.map((entry) => entry.id))
    expect(ids).toContain(ENTITY_ACTION_IDS.inventoryItemReactivate)
    expect(ids).toContain(ENTITY_ACTION_IDS.inventoryItemDelete)
    expect(ids).not.toContain(ENTITY_ACTION_IDS.inventoryItemDeactivate)
  })
})

describe('parts list row menu (AUT-3143)', () => {
  const labels = (fixture: FixtureRole, inactive?: boolean) =>
    renderHook(() => useInventoryRowLifecycle(accessForRole(fixture)))
      .result.current.rowActions({ ...item, inactive } as never)
      .map((action) => action.label)

  it('WHEN the role may edit parts THEN the menu offers the fitting change and delete', () => {
    expect(labels('ADMIN')).toEqual(['Stilllegen', 'Löschen'])
    expect(labels('ADMIN', true)).toEqual(['Aktivieren', 'Löschen'])
  })

  it('WHEN the role may not edit parts THEN the menu offers neither', () => {
    expect(labels('SALES')).toEqual([])
  })
})

describe('creating a taken part number (AUT-3143)', () => {
  const duplicate = { sku: 'BRK-001', itemId: 'item-1', inactive: true }

  it('WHEN the part is deactivated THEN it can be reactivated right there', async () => {
    const onDone = vi.fn()
    wrap(<SkuExistsHint duplicate={duplicate} onDone={onDone} />)
    expect(screen.getByRole('alert')).toHaveTextContent('BRK-001 ist stillgelegt.')
    fireEvent.click(screen.getByRole('button', { name: 'Aktivieren' }))
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Aktivieren' }))
    await waitFor(() => expect(onDone).toHaveBeenCalled())
    expect(writes()).toEqual([['/api/inventory/item-1/reactivate', { method: 'POST' }]])
  })

  it.each([
    ['an active part', 'ADMIN' as const, false],
    ['a role without the right', 'SALES' as const, true],
  ])('WHEN it is %s THEN only the link to the part is offered', (_case, fixture, inactive) => {
    role.current = fixture
    wrap(<SkuExistsHint duplicate={{ ...duplicate, inactive }} onDone={vi.fn()} />)
    expect(screen.getByRole('link', { name: 'Artikel öffnen' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Aktivieren' })).toBeNull()
  })
})

describe('PartStatusBadge (AUT-3143)', () => {
  // The server flags stock that is fully reserved or only at another site: the row then has 0 available.
  it.each([
    [true, true, 'Auslaufteil'],
    [true, false, 'Stillgelegt'],
    [false, false, ''],
  ])('WHEN inactive=%s and discontinued=%s THEN it reads "%s"', (inactive, discontinued, text) => {
    const { container } = render(<PartStatusBadge inactive={inactive} discontinued={discontinued} />)
    expect(container).toHaveTextContent(new RegExp(`^${text}$`))
  })
})

describe('"Stillgelegte anzeigen" (AUT-3143)', () => {
  function Harness() {
    const show = useShowInactiveParts()
    return <InventoryInactiveToggle checked={show.value} onChange={show.set} />
  }

  it('WHEN it is ticked and unticked THEN the URL follows and the page resets', () => {
    wrap(<Harness />, '/inventory?page=3')
    const box = screen.getByRole('checkbox', { name: 'Stillgelegte anzeigen' })
    fireEvent.click(box)
    expect(screen.getByTestId('location')).toHaveTextContent(/^\/inventory\?inactive=1$/)
    fireEvent.click(box)
    expect(screen.getByTestId('location')).toHaveTextContent(/^\/inventory$/)
  })
})
