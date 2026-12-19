import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import type { InventoryCount } from '@/api/inventory-counts'
import { registerGermanUiForTests } from '@/test/german-ui'
import { InventoryCountProgress } from './InventoryCountProgress'

registerGermanUiForTests()

const entry = { id: 'e1', countedByUserId: 'u1', countedByUserName: 'Ana', installationId: null }
const finishedCount = {
  blindCount: false,
  countedLineCount: 1,
  lineCount: 1,
  finishedCounterIds: ['u1'],
  lines: [{ id: 'l1', entries: [entry] }],
} as unknown as InventoryCount

describe('InventoryCountProgress (AUT-2562)', () => {
  afterEach(cleanup)

  it('WHEN a counter has finished THEN no green "Fertig" label is shown', () => {
    render(<InventoryCountProgress count={finishedCount} />)
    expect(screen.getByText('Ana')).toBeInTheDocument()
    expect(screen.queryByText('Fertig')).toBeNull()
  })

  it('WHEN nobody has counted yet THEN no "Noch keine Zähler" text is shown', () => {
    render(<InventoryCountProgress count={{ ...finishedCount, lines: [], finishedCounterIds: [] } as unknown as InventoryCount} />)
    expect(screen.queryByText(/Noch keine Zähler/)).toBeNull()
    expect(screen.queryByTestId('inventory-count-counter')).toBeNull()
  })
})
