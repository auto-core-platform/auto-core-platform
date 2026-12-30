import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import * as workshopApi from '@/api/workshop'
import { changeUiLanguage } from '@/lib/i18n'
import { StagedBoxList } from './StagedBoxList'

vi.mock('@/api/workshop')

const box = (over: Partial<workshopApi.WorkshopStagedBox>): workshopApi.WorkshopStagedBox => ({
  orderId: 'order-1',
  orderNumber: 'WO-2026-0001',
  toteCode: 'TOTE-01',
  toteName: 'Kiste rot',
  mechanicName: 'Max Muster',
  stagedAt: '2026-03-01T08:00:00.000Z',
  stagedByName: 'Tina Teile',
  overdue: false,
  ...over,
})

const boxes = [
  box({ overdue: true }),
  box({ orderId: 'order-2', orderNumber: 'WO-2026-0002', toteCode: 'TOTE-02', toteName: 'Kiste blau', mechanicName: 'Nina Neu' }),
]

function renderList(result: object) {
  vi.mocked(workshopApi.useWorkshopStagedBoxes).mockReturnValue(result as never)
  render(
    <MemoryRouter>
      <StagedBoxList />
    </MemoryRouter>,
  )
}

const search = (value: string) =>
  fireEvent.change(screen.getByRole('searchbox', { name: 'Kiste, Auftrag, Mechaniker' }), { target: { value } })

describe('StagedBoxList (AUT-4092)', () => {
  beforeEach(async () => {
    await changeUiLanguage('de')
  })
  afterEach(cleanup)

  it('shows box, order, mechanic, person and a slip link per box', () => {
    renderList({ data: { data: boxes } })

    expect(screen.getByRole('heading', { name: 'TOTE-01 - Kiste rot' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'WO-2026-0001' })).toHaveAttribute('href', '/workshop/orders/order-1')
    expect(screen.getByText('Max Muster')).toBeInTheDocument()
    expect(screen.getAllByText('Tina Teile')).toHaveLength(2)
    const [slip] = screen.getAllByRole('link', { name: 'Zettel drucken' })
    expect(slip).toHaveAttribute(
      'href',
      '/workshop/pick-list/order-1/tote-slip?mechanic=Max+Muster&tote=TOTE-01+-+Kiste+rot&stagedBy=Tina+Teile',
    )
  })

  it('marks only boxes standing longer than 2 days', () => {
    renderList({ data: { data: boxes } })

    expect(screen.getAllByText('Über 2 Tage')).toHaveLength(1)
  })

  it.each([
    ['box', 'kiste blau'],
    ['order', '0002'],
    ['mechanic', 'nina'],
  ])('finds a box by %s', (_by, term) => {
    renderList({ data: { data: boxes } })

    search(term)

    expect(screen.getAllByTestId('staged-box')).toHaveLength(1)
    expect(screen.getByRole('link', { name: 'WO-2026-0002' })).toBeInTheDocument()
  })

  it('says when the search matches nothing', () => {
    renderList({ data: { data: boxes } })

    search('zzz')

    expect(screen.getByText('Keine Treffer.')).toBeInTheDocument()
  })

  it('shows the empty state', () => {
    renderList({ data: { data: [] } })

    expect(screen.getByText('Keine Kisten bereitgelegt.')).toBeInTheDocument()
  })

  it('shows the load error', () => {
    renderList({ data: undefined, isError: true })

    expect(screen.getByRole('alert')).toHaveTextContent('Kisten konnten nicht geladen werden.')
  })
})
