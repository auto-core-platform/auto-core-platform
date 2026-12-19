import * as React from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { FixtureRole } from '@/access/role-permissions'
import { accessForRole } from '@/access/test-access'
import type { SearchGroup } from '@/api/search'
import { Command, CommandInput, CommandList } from '@/components/ui/command'
import { SearchResults } from './GlobalSearchResultGroupsView'
import { searchGroupsSignature, usePaletteSelection } from './use-palette-selection'

vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole('OWNER' as FixtureRole) }))

const hit = (type: SearchGroup['type'], id: string, title: string) => ({
  type,
  id,
  title,
  subtitle: null,
  href: `/x/${id}`,
  score: 1,
})
const customers: SearchGroup = { type: 'customer', results: [hit('customer', 'c1', 'QA24 Kunde')] }
const vehicles: SearchGroup = { type: 'vehicle', results: [hit('vehicle', 'v1', 'QA24 Fahrzeug')] }
const orders: SearchGroup = { type: 'workshop_order', results: [hit('workshop_order', 'w1', 'QA24 Auftrag')] }

function Harness({ groups, initial = 'QA24', open = true }: { groups: SearchGroup[]; initial?: string; open?: boolean }) {
  const [search, setSearch] = React.useState(initial)
  const { commandProps, setListElement, onKeyDown } = usePaletteSelection(open, search, searchGroupsSignature(groups))
  return (
    <Command shouldFilter={false} {...commandProps}>
      <CommandInput value={search} onValueChange={setSearch} onKeyDown={onKeyDown} aria-label="q" />
      <CommandList ref={setListElement}>
        <SearchResults
          groups={groups}
          isLoading={false}
          isSearching={false}
          error={null}
          hasSections={false}
          activeSiteId={null}
          sites={[]}
          query={search}
          onSelect={() => undefined}
          onNavigate={() => undefined}
        />
      </CommandList>
    </Command>
  )
}

const selectedTitle = () => document.querySelector('[cmdk-item][aria-selected="true"]')?.textContent ?? ''

describe('usePaletteSelection', () => {
  afterEach(cleanup)

  it('keeps the first row selected while groups arrive in reverse registry order', () => {
    const { rerender } = render(<Harness groups={[orders]} />)
    expect(selectedTitle()).toContain('QA24 Auftrag')
    rerender(<Harness groups={[orders, vehicles]} />)
    expect(selectedTitle()).toContain('QA24 Fahrzeug')
    rerender(<Harness groups={[orders, vehicles, customers]} />)
    expect(selectedTitle()).toContain('QA24 Kunde')
  })

  it('keeps the user selection when another group arrives', () => {
    const { rerender } = render(<Harness groups={[customers, vehicles]} />)
    fireEvent.keyDown(screen.getByLabelText('q'), { key: 'ArrowDown' })
    expect(selectedTitle()).toContain('QA24 Fahrzeug')
    rerender(<Harness groups={[customers, vehicles, orders]} />)
    expect(selectedTitle()).toContain('QA24 Fahrzeug')
  })

  it('returns to the first row and resets navigation when the search text changes', () => {
    const { rerender } = render(<Harness groups={[customers, vehicles]} />)
    const input = screen.getByLabelText('q')
    fireEvent.keyDown(input, { key: 'ArrowDown' })
    act(() => {
      fireEvent.change(input, { target: { value: 'QA2' } })
    })
    expect(selectedTitle()).toContain('QA24 Kunde')
    rerender(<Harness groups={[orders, customers, vehicles]} />)
    expect(selectedTitle()).toContain('QA24 Kunde')
  })

  it('selects the first row again after returning to a text the user navigated in', () => {
    const { rerender } = render(<Harness groups={[vehicles, orders]} />)
    const input = screen.getByLabelText('q')
    fireEvent.keyDown(input, { key: 'ArrowDown' })
    expect(selectedTitle()).toContain('QA24 Auftrag')
    fireEvent.change(input, { target: { value: 'QA2' } })
    fireEvent.change(input, { target: { value: 'QA24' } })
    rerender(<Harness groups={[customers, vehicles, orders]} />)
    expect(selectedTitle()).toContain('QA24 Kunde')
  })

  it('starts at the first row when the palette is reopened after navigating', () => {
    const { rerender } = render(<Harness groups={[customers, vehicles]} initial="" />)
    fireEvent.keyDown(screen.getByLabelText('q'), { key: 'ArrowDown' })
    expect(selectedTitle()).toContain('QA24 Fahrzeug')
    rerender(<Harness groups={[customers, vehicles]} initial="" open={false} />)
    rerender(<Harness groups={[customers, vehicles]} initial="" open />)
    expect(selectedTitle()).toContain('QA24 Kunde')
  })
})
