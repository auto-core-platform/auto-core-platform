import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { Command, CommandList } from '@/components/ui/command'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { FixtureRole } from '@/access/role-permissions'
import { accessForRole } from '@/access/test-access'
import type { SearchGroup } from '@/api/search'
import { PrefixHelp, RecentItemsGroup, SearchResults } from './GlobalSearchResultGroupsView'

const mocks = vi.hoisted(() => ({ role: 'OWNER' as string }))
vi.mock('@/api/auth-session', () => ({ useAuthSession: () => ({ data: { activeRole: mocks.role } }) }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(mocks.role as FixtureRole) }))

const ACTIVE_SITE = 'site-active'
const result = (type: SearchGroup['type'], id: string, title: string, extra: object = {}) => ({
  type,
  id,
  title,
  subtitle: null,
  href: `/x/${id}`,
  score: 1,
  ...extra,
})

function renderResults(props: Partial<React.ComponentProps<typeof SearchResults>> = {}) {
  const onSelect = vi.fn()
  const onNavigate = vi.fn()
  render(
    <Command shouldFilter={false}>
      <CommandList>
        <SearchResults
          groups={[]}
          isLoading={false}
          isSearching={false}
          error={null}
          hasSections={false}
          activeSiteId={ACTIVE_SITE}
          sites={[
            { id: ACTIVE_SITE, code: 'A', name: 'Wien', legalEntityId: 'le-1' },
            { id: 'site-other', code: 'B', name: 'Graz', legalEntityId: 'le-1' },
          ]}
          query="muster"
          onSelect={onSelect}
          onNavigate={onNavigate}
          {...props}
        />
      </CommandList>
    </Command>,
  )
  return { onSelect, onNavigate }
}

describe('SearchResults', () => {
  afterEach(() => {
    cleanup()
    vi.useRealTimers()
  })

  it('shows the remaining amount of a legacy open item in the number format of the language', () => {
    renderResults({
      groups: [
        {
          type: 'legacy_open_item',
          results: [result('legacy_open_item', 'o1', 'RE-A-1001', { subtitle: 'Muster GmbH · 1234.50 EUR' })],
        },
      ],
    })
    const subtitle = screen.getByText(/^Muster GmbH · /)
    expect(subtitle).toHaveTextContent(/^Muster GmbH · €\s1\.234,50$/)
    expect(subtitle).not.toHaveTextContent('1234.50')
  })

  it('lists a deactivated similarity hit after active ones with a lower score (AUT-3716)', () => {
    renderResults({
      groups: [
        {
          type: 'vendor',
          results: [
            result('vendor', 's1', 'Altlieferant', { fuzzy: true, inactive: true, score: 0.4 }),
            result('vendor', 's2', 'Neulieferant', { fuzzy: true, score: 0.2 }),
          ],
        },
      ],
    })
    const hits = within(screen.getByTestId('global-search-did-you-mean')).getAllByText(/lieferant$/)
    expect(hits.map((node) => node.textContent)).toEqual(['Neulieferant', 'Altlieferant'])
  })

  it('renders streamed groups in palette order, each with its label', () => {
    renderResults({
      groups: [
        { type: 'workshop_order', results: [result('workshop_order', 'w1', 'WO-2026-0001')] },
        { type: 'part', results: [result('part', 'p1', 'Bremsscheibe')] },
        { type: 'customer', results: [result('customer', 'c1', 'Erika Muster')] },
      ],
    })

    const headings = screen.getAllByText(/^(Kunden|Werkstattaufträge|Teile)$/).map((el) => el.textContent)
    expect(headings).toEqual(['Kunden', 'Werkstattaufträge', 'Teile'])
    expect(screen.getByText('Erika Muster')).toBeInTheDocument()
  })

  it('renders tyre_set group with localized status in subtitle', () => {
    renderResults({
      groups: [
        {
          type: 'tyre_set',
          results: [
            result('tyre_set', 'ts1', 'Winterräder T-1130QA', {
              subtitle: 'IN_STORAGE · R1 · A3 · Max Mustermann',
              href: '/workshop/tyre-storage/ts1',
            }),
          ],
        },
      ],
    })

    expect(screen.getByText('Reifensätze')).toBeInTheDocument()
    expect(screen.getByText('Winterräder T-1130QA')).toBeInTheDocument()
    expect(screen.getByText('Eingelagert · R1 · A3 · Max Mustermann')).toBeInTheDocument()
  })

  it('renders a campaign code hit with the localized type (AUT-1798)', () => {
    renderResults({
      groups: [
        {
          type: 'vehicle_notice',
          results: [
            result('vehicle_notice', 'UIA-RC-77', 'UIA-RC-77', {
              subtitle: 'RECALL · Airbag',
              href: '/vehicles/open-campaigns?code=UIA-RC-77',
            }),
          ],
        },
      ],
    })

    expect(screen.getByText('Aktionen')).toBeInTheDocument()
    expect(screen.getByText('Rückruf · Airbag')).toBeInTheDocument()
  })

  it('renders a stock transfer hit with localized status and direction', () => {
    renderResults({
      groups: [
        {
          type: 'stock_transfer',
          results: [
            result('stock_transfer', 'st1', 'TR-2026-0006', {
              subtitle: 'REQUESTED · Wien → Graz',
              href: '/stock-transfers/st1',
            }),
          ],
        },
      ],
    })

    expect(screen.getByText('Umlagerungen')).toBeInTheDocument()
    expect(screen.getByText('TR-2026-0006')).toBeInTheDocument()
    expect(screen.getByText('Angefragt · Wien → Graz')).toBeInTheDocument()
  })

  it('renders a stocktake hit with localized status and site', () => {
    renderResults({
      groups: [
        {
          type: 'inventory_count',
          results: [result('inventory_count', 'ic1', 'IV-2026-0002', { subtitle: 'OPEN · Wien', href: '/inventory-counts/ic1' })],
        },
      ],
    })

    expect(screen.getByText('Inventuren')).toBeInTheDocument()
    expect(screen.getByText('IV-2026-0002')).toBeInTheDocument()
    expect(screen.getByText(/· Wien$/)).toBeInTheDocument()
  })

  it('localizes the tyre set status when the set number leads the subtitle', () => {
    renderResults({
      groups: [
        {
          type: 'tyre_set',
          results: [
            result('tyre_set', 'ts1', 'Winterräder T-1130QA', {
              subtitle: 'TS-000042 · IN_STORAGE · R1 · A3 · Max Mustermann',
              href: '/workshop/tyre-storage/ts1',
            }),
          ],
        },
      ],
    })

    expect(screen.getByText('TS-000042 · Eingelagert · R1 · A3 · Max Mustermann')).toBeInTheDocument()
  })

  it('keeps the other groups when one group is unavailable', () => {
    renderResults({
      groups: [
        { type: 'customer', results: [], error: 'unavailable' },
        { type: 'vehicle', results: [result('vehicle', 'v1', 'W-12345AB')] },
      ],
    })

    expect(screen.getByRole('status')).toHaveTextContent('Diese Ergebnisse sind vorübergehend nicht verfügbar.')
    expect(screen.getByText('Kunden')).toBeInTheDocument()
    expect(screen.getByText('W-12345AB')).toBeInTheDocument()
    expect(screen.queryByText('Suche vorübergehend nicht verfügbar.')).not.toBeInTheDocument()
  })

  it('does not render a group without results or error (a type the role may not see)', () => {
    renderResults({
      groups: [
        { type: 'invoice', results: [] },
        { type: 'customer', results: [result('customer', 'c1', 'Erika Muster')] },
      ],
    })

    expect(screen.queryByText('Rechnungen')).not.toBeInTheDocument()
  })

  it('badges a hit of another site with the site name, and an unknown site generically', () => {
    renderResults({
      groups: [
        {
          type: 'workshop_order',
          results: [
            result('workshop_order', 'w1', 'WO-ACTIVE', { siteId: ACTIVE_SITE }),
            result('workshop_order', 'w2', 'WO-GRAZ', { siteId: 'site-other' }),
            result('workshop_order', 'w3', 'WO-GONE', { siteId: 'site-unknown' }),
          ],
        },
      ],
    })

    const row = (title: string) => screen.getByText(title).closest('[cmdk-item]') as HTMLElement
    expect(within(row('WO-ACTIVE')).queryByText('Wien')).not.toBeInTheDocument()
    expect(within(row('WO-GRAZ')).getByText('Graz')).toBeInTheDocument()
    expect(within(row('WO-GONE')).getByText('Anderer Standort')).toBeInTheDocument()
  })

  it('names the site of a tyre set stored away from the active one (AUT-4189)', () => {
    renderResults({
      activeSiteId: 'site-other',
      groups: [{ type: 'tyre_set', results: [result('tyre_set', 'ts1', 'Winterreifen Octavia', { siteId: ACTIVE_SITE })] }],
    })

    const row = screen.getByText('Winterreifen Octavia').closest('[cmdk-item]') as HTMLElement
    expect(within(row).getByText('Wien')).toBeInTheDocument()
  })

  it('shows the accessible spinner after the refresh indicator delay', async () => {
    vi.useFakeTimers()
    renderResults({ isLoading: true, isSearching: true })

    expect(screen.queryByRole('status', { name: 'Laden…' })).not.toBeInTheDocument()
    await act(() => vi.advanceTimersByTimeAsync(200))
    expect(screen.getByRole('status', { name: 'Laden…' })).toBeVisible()
  })

  it('keeps the empty message hidden while the query debounces', () => {
    renderResults({ isSearching: true })

    expect(screen.queryByText(/Keine Teile/)).not.toBeInTheDocument()
  })

  it('shows the whole-request failure as the unavailable state', () => {
    renderResults({ error: new Error('boom') })

    expect(screen.getByText('Suche vorübergehend nicht verfügbar.')).toBeInTheDocument()
  })

  it('shows the no-match message only when nothing else is on offer', () => {
    renderResults()
    expect(screen.getByText('Keine Treffer für „muster“.')).toBeInTheDocument()
    expect(screen.queryByText(/^Teilenummer, Bezeichnung, vollständigen Namen/)).not.toBeInTheDocument()

    cleanup()
    renderResults({ hasSections: true })
    expect(screen.queryByText(/passen zu/)).not.toBeInTheDocument()
  })

  it('words the empty state for a mechanic around their own tasks', () => {
    mocks.role = 'TECH'
    try {
      renderResults({ query: 'Bremsbeläge', groups: [{ type: 'mechanic_task', results: [] }] })
      expect(screen.getByText('Keine Ihrer Aufgaben passt zu „Bremsbeläge“.')).toBeInTheDocument()
      expect(screen.queryByText('Aufgabentitel, Kennzeichen oder Auftragsnummer versuchen.')).not.toBeInTheDocument()
      expect(screen.queryByText(/Vollständigen Namen/)).not.toBeInTheDocument()
    } finally {
      mocks.role = 'OWNER'
    }
  })

  it('shows a task hit that opens the mechanic task', () => {
    const { onSelect } = renderResults({
      groups: [
        {
          type: 'mechanic_task',
          results: [
            result('mechanic_task', 't1', 'Ölservice', {
              subtitle: 'WO-2026-0004 · Renault Clio · W-90UA',
              href: '/mechanic/tasks/t1',
            }),
          ],
        },
      ],
    })
    expect(screen.getByText('Meine Aufgaben')).toBeInTheDocument()
    screen.getByText('Ölservice').click()
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ href: '/mechanic/tasks/t1' }))
  })

  it('selects the result that was clicked', () => {
    const { onSelect } = renderResults({
      groups: [{ type: 'customer', results: [result('customer', 'c1', 'Erika Muster')] }],
    })

    screen.getByText('Erika Muster').click()

    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ id: 'c1', href: '/x/c1' }))
  })
})

describe('RecentItemsGroup', () => {
  afterEach(cleanup)

  const item = { type: 'customer' as const, id: 'c1', title: 'Erika Muster', subtitle: null, href: '/customers/c1' }

  it('lists recent items and removes one without selecting it', () => {
    const onSelect = vi.fn()
    const onRemove = vi.fn()
    render(
      <Command shouldFilter={false}>
        <CommandList>
          <RecentItemsGroup items={[item]} onSelect={onSelect} onRemove={onRemove} />
        </CommandList>
      </Command>,
    )

    expect(screen.getByText('Zuletzt geöffnet')).toBeInTheDocument()
    screen.getByRole('button', { name: /Erika Muster.*entfernen/ }).click()

    expect(onRemove).toHaveBeenCalledWith(item)
    expect(onSelect).not.toHaveBeenCalled()
  })

  it('does not let Enter on the remove button select the highlighted item', () => {
    const onSelect = vi.fn()
    render(
      <Command shouldFilter={false}>
        <CommandList>
          <RecentItemsGroup items={[item]} onSelect={onSelect} onRemove={vi.fn()} />
        </CommandList>
      </Command>,
    )

    fireEvent.keyDown(screen.getByRole('button', { name: /entfernen/ }), { key: 'Enter' })

    expect(onSelect).not.toHaveBeenCalled()
  })

  it('renders nothing without items', () => {
    const { container } = render(<RecentItemsGroup items={[]} onSelect={vi.fn()} onRemove={vi.fn()} />)

    expect(container).toBeEmptyDOMElement()
  })
})

describe('part hits', () => {
  const part = (extra: object = {}) =>
    result('part', 'p1', 'Oil Filter - Mahle model 7', {
      subtitle: 'OF-1007-MAH',
      href: '/inventory/p1/ledger?sku=OF-1007-MAH',
      ...extra,
    })

  afterEach(() => {
    cleanup()
    mocks.role = 'OWNER'
  })

  it('AUT-2292: appends +N for further bins after the primary bin', () => {
    renderResults({
      groups: [
        { type: 'part', results: [part({ availableQuantity: 32, binLocation: 'WH-VIE-01-A01 — Regal A', binLocationMore: 1 })] },
      ],
    })

    expect(screen.getByText('OF-1007-MAH · 32 Stk. · WH-VIE-01-A01 — Regal A +1')).toBeInTheDocument()
  })

  it('shows available quantity and bin of the active site under the SKU', () => {
    renderResults({
      groups: [{ type: 'part', results: [part({ availableQuantity: 14, binLocation: 'Regal A, Fach 01' })] }],
    })

    expect(screen.getByText('OF-1007-MAH · 14 Stk. · Regal A, Fach 01')).toBeInTheDocument()
  })

  it('adds the open on-order quantity to the part subtitle (AUT-1576)', () => {
    renderResults({
      groups: [{ type: 'part', results: [part({ availableQuantity: 14, binLocation: 'A', onOrderQuantity: 4 })] }],
    })

    expect(screen.getByText('OF-1007-MAH · 14 Stk. · A · 4 bestellt')).toBeInTheDocument()
  })

  it('shows "no bin" for stock-free parts instead of hiding the quantity', () => {
    renderResults({
      groups: [{ type: 'part', results: [part({ availableQuantity: 0, binLocation: null })] }],
    })

    expect(screen.getByText('OF-1007-MAH · 0 Stk. · Kein Platz')).toBeInTheDocument()
  })

  it('keeps the plain SKU when the API sent no stock', () => {
    renderResults({ groups: [{ type: 'part', results: [part()] }] })

    expect(screen.getByText('OF-1007-MAH')).toBeInTheDocument()
  })

  it('offers receive, move and adjust under the best hit and opens the dialog deep link', () => {
    const { onNavigate } = renderResults({
      groups: [{ type: 'part', results: [part({ availableQuantity: 14, binLocation: 'A' })] }],
    })

    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual([
      'Oil Filter - Mahle model 7OF-1007-MAH · 14 Stk. · A',
      'Einbuchen',
      'Umlagern',
      'Korrigieren',
    ])
    fireEvent.click(screen.getByRole('option', { name: 'Umlagern' }))

    expect(onNavigate).toHaveBeenCalledWith('/inventory/p1/ledger?sku=OF-1007-MAH&action=inventoryItem.move')
  })

  it('offers the stock actions for the first hit only', () => {
    renderResults({
      groups: [{ type: 'part', results: [part(), result('part', 'p2', 'Other', { href: '/inventory/p2/ledger?sku=X' })] }],
    })

    expect(screen.getAllByRole('option', { name: 'Einbuchen' })).toHaveLength(1)
  })

  it('hides the stock actions for a role without stock permissions', () => {
    mocks.role = 'TECH'
    renderResults({ groups: [{ type: 'part', results: [part()] }] })

    expect(screen.getAllByRole('option')).toHaveLength(1)
    expect(screen.queryByRole('option', { name: 'Einbuchen' })).not.toBeInTheDocument()
  })
})

describe('PrefixHelp', () => {
  it('lists every prefix with its type label', () => {
    render(<PrefixHelp />)

    for (const prefix of ['k:', 'fz:', 'a:', 'r:', 't:']) expect(screen.getByText(prefix)).toBeInTheDocument()
    expect(screen.queryByText('Mit Präfix gezielt suchen:')).not.toBeInTheDocument()
    expect(screen.getByText(/Werkstattaufträge/)).toBeInTheDocument()
  })

  afterEach(() => {
    mocks.role = 'OWNER'
  })

  it.each([
    ['TECH', ['mt'], ['k', 'r', 'g', 'op', 'er', 'm', 'u', 'f', 's', 'iv']],
    ['SALES', ['k', 'r', 'oa', 'rf', 'iv'], ['m', 'u', 'f', 's', 'op', 'mt']],
    ['DEMO', ['k', 'r', 'a'], ['g', 'oa', 'rf', 'iv', 'm', 'u', 'f', 's', 'op', 'mt']],
    ['ACCOUNTING', ['k', 'a', 'r', 'g', 'l', 'er', 'op', 'iv'], ['m', 'u', 'f', 's', 'oa', 'rf', 'mt']],
    ['ADMIN', ['k', 'm', 'u', 'f', 's', 'op', 'oa', 'iv'], ['mt']],
  ])('WHEN %s opens the help THEN only prefixes of searchable areas are offered (AUT-2610)', (role, shown, hidden) => {
    mocks.role = role
    render(<PrefixHelp />)

    for (const prefix of shown) expect(screen.getByText(`${prefix}:`)).toBeInTheDocument()
    for (const prefix of hidden) expect(screen.queryByText(`${prefix}:`)).not.toBeInTheDocument()
  })
})
