import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it } from 'vitest'
import { AvailableSuccessorLink, SupersededByLink } from './SupersededByLink'

const wrap = (node: React.ReactNode) => render(<MemoryRouter>{node}</MemoryRouter>)

describe('SupersededByLink (AUT-1472)', () => {
  afterEach(cleanup)

  it('WHEN the item has a direct successor THEN it links to the successor detail', () => {
    wrap(<SupersededByLink item={{ superseded_by: { id: 'n1', sku: '06J-115-403-Q' } }} />)
    const link = screen.getByTestId('superseded-by-link')
    expect(link).toHaveAttribute('href', '/inventory/n1/ledger')
    expect(link).toHaveTextContent('06J-115-403-Q')
  })

  it('WHEN there is no successor THEN nothing renders', () => {
    const { container } = wrap(<SupersededByLink item={{ superseded_by: null }} />)
    expect(container).toBeEmptyDOMElement()
  })

  it('WHEN the chain end is available THEN SKU, link and quantity render', () => {
    wrap(<AvailableSuccessorLink item={{ available_successor: { id: 'e1', sku: '06J-115-561-B', quantity_available: 23 } }} />)
    expect(screen.getByTestId('available-successor-link')).toHaveAttribute('href', '/inventory/e1/ledger')
    expect(screen.getByText(/\(23 Stk\.\)/)).toBeInTheDocument()
  })

  it('WHEN no chain end exists THEN nothing renders', () => {
    const { container } = wrap(<AvailableSuccessorLink item={{ available_successor: null }} />)
    expect(container).toBeEmptyDOMElement()
  })
})
