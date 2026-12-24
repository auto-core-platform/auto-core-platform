import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'

import { accessForRole } from '@/access/test-access'
import { registerGermanUiForTests } from '@/test/german-ui'
import { CustomerGdprErasureCard } from './CustomerGdprErasureCard'

let mockRole: Parameters<typeof accessForRole>[0] = 'ADMIN'
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(mockRole) }))
const useStatus = vi.hoisted(() => vi.fn())
vi.mock('@/api/customer-gdpr', () => ({ useCustomerErasureStatus: useStatus, useCompleteErasureResponse: vi.fn() }))

registerGermanUiForTests()

function Search() {
  return <output data-testid='search'>{useLocation().search}</output>
}

function renderCard() {
  return render(
    <MemoryRouter initialEntries={['/customers/c1?tab=consent']}>
      <CustomerGdprErasureCard customerId='c1' />
      <Search />
    </MemoryRouter>,
  )
}

describe('CustomerGdprErasureCard (AUT-2819)', () => {
  it.each(['SALES', 'ACCOUNTING', 'TECH'] as const)('hides the card and loads nothing for %s', (role) => {
    mockRole = role
    useStatus.mockReturnValue({ data: undefined })
    renderCard()
    expect(screen.queryByTestId('customer-gdpr-erasure-card')).toBeNull()
    expect(useStatus).toHaveBeenLastCalledWith('c1', false)
  })

  it('shows the reply deadline and opens the erase dialog of the page without leaving the tab', () => {
    mockRole = 'ADMIN'
    useStatus.mockReturnValue({
      data: {
        state: 'PENDING_REPLY',
        erasureRequestedAt: '2026-12-01T12:00:00.000Z',
        erasureResponseDueAt: '2027-01-01T12:00:00.000Z',
      },
    })
    renderCard()
    expect(screen.getByTestId('gdpr-card-pending-text').textContent).toContain('01.01.2027')
    fireEvent.click(screen.getByRole('button', { name: 'Daten löschen' }))
    expect(screen.getByTestId('search').textContent).toBe('?tab=consent&action=customer.gdprErase')
  })
})
