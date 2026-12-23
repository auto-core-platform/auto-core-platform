import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useAuthSession } from '@/api/auth-session'
import { useMySites } from '@/api/sites'
import { SalesOrderSiteBadge } from './SalesOrderSiteBadge'

vi.mock('@/api/auth-session', () => ({ useAuthSession: vi.fn() }))
vi.mock('@/api/sites', () => ({ useMySites: vi.fn() }))

function renderBadge(siteId: string | null, activeSiteId: string | null) {
  vi.mocked(useAuthSession).mockReturnValue({ data: { activeSiteId } } as ReturnType<typeof useAuthSession>)
  vi.mocked(useMySites).mockReturnValue({
    data: [{ id: 'wien', name: 'Wien' }, { id: 'graz', name: 'Graz' }],
  } as ReturnType<typeof useMySites>)
  return render(<SalesOrderSiteBadge siteId={siteId} />)
}

describe('SalesOrderSiteBadge (AUT-3362)', () => {
  afterEach(cleanup)

  it('names the site of an order that belongs to another site than the active one', () => {
    renderBadge('wien', 'graz')
    expect(screen.getByTestId('sales-order-site-badge')).toHaveTextContent('Standort Wien')
  })

  it.each([
    ['the order is at the active site', 'graz', 'graz'],
    ['the active site is unknown', 'wien', null],
    ['the order site is not one of my sites', 'linz', 'graz'],
    ['the order has no site', null, 'graz'],
  ])('shows nothing when %s', (_case, siteId, activeSiteId) => {
    const { container } = renderBadge(siteId, activeSiteId)
    expect(container).toBeEmptyDOMElement()
  })
})
