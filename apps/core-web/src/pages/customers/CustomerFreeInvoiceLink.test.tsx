import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'

import { accessForRole } from '@/access/test-access'
import { useAccess } from '@/access/use-access'
import { CustomerFreeInvoiceLink } from './CustomerFreeInvoiceLink'

vi.mock('@/access/use-access', () => ({ useAccess: vi.fn() }))

const renderFor = (role: Parameters<typeof accessForRole>[0]) => {
  vi.mocked(useAccess).mockReturnValue(accessForRole(role))
  render(
    <MemoryRouter>
      <CustomerFreeInvoiceLink customerId="c1" />
    </MemoryRouter>,
  )
}

describe('CustomerFreeInvoiceLink (AUT-3333)', () => {
  it('links to the free invoice dialog with the customer preselected', () => {
    renderFor('SALES')

    expect(screen.getByRole('link')).toHaveAttribute('href', '/sales/invoices?customerId=c1&action=invoice.createFree')
  })

  it('is hidden from a role that may not create invoice drafts', () => {
    renderFor('ACCOUNTING')

    expect(screen.queryByRole('link')).not.toBeInTheDocument()
  })
})
