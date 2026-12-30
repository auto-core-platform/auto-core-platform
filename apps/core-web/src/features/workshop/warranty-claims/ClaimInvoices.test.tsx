import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { toAccess } from '@/access/access'
import { useAccess } from '@/access/use-access'
import type { WarrantyClaim } from '@/api/types'
import { registerGermanUiForTests } from '@/test/german-ui'
import { ClaimInvoices } from './ClaimInvoices'

vi.mock('@/access/use-access', () => ({ useAccess: vi.fn() }))

registerGermanUiForTests()

function show(invoices: WarrantyClaim['invoices'], permissions: string[] = ['invoice.read']) {
  vi.mocked(useAccess).mockReturnValue(toAccess({ permissions, uiProfile: 'STANDARD', permissionsVersion: 't' }))
  return render(
    <MemoryRouter>
      <ClaimInvoices invoices={invoices} />
    </MemoryRouter>,
  )
}

afterEach(cleanup)

describe('ClaimInvoices (AUT-4228)', () => {
  const invoices: WarrantyClaim['invoices'] = [{ id: 'inv-1', number: 'RE-2026-7', status: 'ISSUED' }]

  it('links the invoices of the claim', () => {
    show(invoices)

    expect(screen.getByRole('heading', { name: 'Rechnungen' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'RE-2026-7' })).toHaveAttribute('href', '/sales/invoices/inv-1')
  })

  it('names the invoice without a link when the member may not read invoices', () => {
    show(invoices, [])

    expect(screen.getByText('RE-2026-7')).toBeInTheDocument()
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
  })

  it('shows nothing while the claim is on no invoice', () => {
    const { container } = show([])

    expect(container).toBeEmptyDOMElement()
  })
})
