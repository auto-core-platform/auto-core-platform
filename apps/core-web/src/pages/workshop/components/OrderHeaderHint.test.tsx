import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import type { CatalogSearchSession } from '@/features/workshop/catalog-source-copy'
import { registerGermanUiForTests } from '@/test/german-ui'
import { OrderHeaderHint } from './OrderHeaderHint'

registerGermanUiForTests()
afterEach(cleanup)

const failedParts: CatalogSearchSession = {
  parts: { concern: 'PARTS', sourceUsed: 'AFTERMARKET', oemStatus: 'ERROR', fallbackReason: 'ERROR' },
  labor: null,
}

describe('OrderHeaderHint (AUT-2721)', () => {
  it('renders one pointer to the tasks when a catalog problem and an online request apply', () => {
    render(<OrderHeaderHint catalogSearchSession={failedParts} hasOnlineRequest />)
    const hints = screen.getAllByTestId('order-header-hint')
    expect(hints).toHaveLength(1)
    expect(hints[0]).toHaveAttribute('data-hint-kind', 'CATALOG_BLOCKING')
    expect(hints[0]).toHaveAttribute('href', '#order-repair-tasks')
    expect(hints[0]).toHaveTextContent('Katalogsuche eingeschränkt · Zu den Aufgaben')
  })

  it('points to the order info for an online request alone', () => {
    render(<OrderHeaderHint hasOnlineRequest />)
    expect(screen.getByTestId('order-header-hint')).toHaveAttribute('href', '#order-info')
    expect(screen.getByTestId('order-header-hint')).toHaveAttribute('data-hint-kind', 'ONLINE_REQUEST')
  })

  it('renders nothing without a hint', () => {
    const { container } = render(<OrderHeaderHint hasOnlineRequest={false} />)
    expect(container).toBeEmptyDOMElement()
  })
})
