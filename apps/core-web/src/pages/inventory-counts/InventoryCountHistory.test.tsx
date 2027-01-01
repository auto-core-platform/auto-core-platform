import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import type { InventoryCount } from '@/api/inventory-counts'
import { registerGermanUiForTests } from '@/test/german-ui'
import deInventory from '../../../../../locales/de/inventory.json'
import { historyRows, InventoryCountHistory } from './InventoryCountHistory'

registerGermanUiForTests()

const labels = deInventory.inventoryCounts.detail.history

function count(overrides: Partial<InventoryCount>): InventoryCount {
  return {
    createdAt: '2026-12-01T08:00:00.000Z',
    createdByName: 'Anna Admin',
    openedAt: null,
    openedByName: null,
    completedAt: null,
    completedByName: null,
    postedAt: null,
    postedByName: null,
    cancelledAt: null,
    cancelledByName: null,
    ...overrides,
  } as InventoryCount
}

describe('InventoryCountHistory (AUT-2122)', () => {
  afterEach(cleanup)

  it('lists only the steps that happened, in order', () => {
    const rows = historyRows(
      count({ openedAt: '2026-12-01T09:00:00.000Z', completedAt: '2026-12-02T09:00:00.000Z', completedByName: 'Bob Buchhalter' }),
    )
    expect(rows.map((row) => row.step)).toEqual(['created', 'opened', 'completed'])
  })

  it('shows who did each step and System instead of an empty name (AUT-2558)', () => {
    render(
      <InventoryCountHistory
        count={count({
          openedAt: '2026-12-01T09:00:00.000Z',
          completedAt: '2026-12-02T09:00:00.000Z',
          completedByName: 'Bob Buchhalter',
          postedAt: '2026-12-03T09:00:00.000Z',
          postedByName: 'Cora Chefin',
        })}
      />,
    )
    expect(screen.getByTestId('inventory-count-history-created').textContent).toContain(`${labels.created}`)
    expect(screen.getByTestId('inventory-count-history-created').textContent).toContain('von Anna Admin')
    expect(screen.getByTestId('inventory-count-history-completed').textContent).toContain('von Bob Buchhalter')
    expect(screen.getByTestId('inventory-count-history-posted').textContent).toContain('von Cora Chefin')
    expect(screen.getByTestId('inventory-count-history-opened').textContent).toContain(`von ${deInventory.ledger.systemUser}`)
    expect(screen.getByTestId('inventory-count-history-opened').textContent).not.toContain('null')
    expect(screen.queryByTestId('inventory-count-history-cancelled')).toBeNull()
  })

  it('shows the posting date next to the real time of posting (AUT-4893)', () => {
    render(<InventoryCountHistory count={count({ postedAt: '2027-01-05T09:00:00.000Z', postingDate: '2026-12-31' })} />)
    const posted = screen.getByTestId('inventory-count-history-posted').textContent
    expect(posted).toContain('05.01.2027')
    expect(posted).toContain(' · Buchungsdatum 31.12.2026')
  })

  it('leaves the posting date out on the day of posting (AUT-4893)', () => {
    render(<InventoryCountHistory count={count({ postedAt: '2027-01-04T23:30:00.000Z', postingDate: '2027-01-05' })} />)
    expect(screen.getByTestId('inventory-count-history-posted').textContent).not.toContain('Buchungsdatum')
  })

  it('shows the cancelling person for a cancelled count', () => {
    render(<InventoryCountHistory count={count({ cancelledAt: '2026-12-02T09:00:00.000Z', cancelledByName: 'Dora Disponent' })} />)
    expect(screen.getByTestId('inventory-count-history-cancelled').textContent).toContain('von Dora Disponent')
  })
})
