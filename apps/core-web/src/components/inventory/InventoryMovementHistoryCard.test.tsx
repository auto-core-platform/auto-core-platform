import { fireEvent, render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { InventoryMovementSummary } from '@/api/inventory'
import { deInventory } from '@/test/de-inventory'
import { registerGermanUiForTests } from '@/test/german-ui'
import { InventoryMovementHistoryCard } from './InventoryMovementHistoryCard'

registerGermanUiForTests()

const texts = deInventory.movementHistory

const SUMMARY: InventoryMovementSummary = {
  last_issue: { acp: '2026-12-02', before_acp: '2021-03-14' },
  last_receipt: { acp: null, before_acp: '2020-11-02' },
  first_receipt: { acp: null, before_acp: null },
  months: [
    { month: '2026-12', acp: '4.000', before_acp: null },
    { month: '2026-10', acp: '0.000', before_acp: '-3.000' },
  ],
}

const renderCard = (movement_summary?: InventoryMovementSummary) =>
  render(<InventoryMovementHistoryCard item={{ unit: 'pcs', movement_summary }} />)

const figure = (label: string) => screen.getByText(label).parentElement?.textContent

describe('InventoryMovementHistoryCard', () => {
  it('WHEN figures were taken over THEN each date shows ACP and the value marked "vor ACP"', () => {
    renderCard(SUMMARY)

    expect(figure(texts.lastIssue)).toBe(`${texts.lastIssue}02.12.202614.03.2021 · vor ACP`)
    expect(figure(texts.lastReceipt)).toBe(`${texts.lastReceipt}–02.11.2020 · vor ACP`)
    expect(figure(texts.firstReceipt)).toBe(`${texts.firstReceipt}–`)
  })

  it('WHEN the months are opened THEN both quantities show and a negative month keeps its minus', () => {
    renderCard(SUMMARY)
    expect(screen.queryByRole('table')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: texts.issuedPerMonth }))

    const cells = (name: RegExp) =>
      within(screen.getByRole('row', { name })).getAllByRole('cell').map((cell) => cell.textContent)
    expect(cells(/12\/2026/)).toEqual(['12/2026', '4 Stk.', '–'])
    expect(cells(/10\/2026/)).toEqual(['10/2026', '0 Stk.', '-3 Stk.'])
  })

  it('WHEN only dates were taken over THEN there is no month list', () => {
    renderCard({ ...SUMMARY, months: [] })

    expect(screen.getByTestId('inventory-movement-history')).toBeInTheDocument()
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })

  it('WHEN nothing was taken over THEN there is no card', () => {
    const { container } = renderCard()

    expect(container).toBeEmptyDOMElement()
  })
})
