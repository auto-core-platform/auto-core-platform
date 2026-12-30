import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { toAccess } from '@/access/access'
import { useAccess } from '@/access/use-access'
import type { Invoice } from '@/api/types'
import { i18n } from '@/lib/i18n'
import { registerGermanUiForTests } from '@/test/german-ui'
import { InvoiceWarrantyClaimsCard } from './InvoiceWarrantyClaimsCard'

vi.mock('@/access/use-access', () => ({ useAccess: vi.fn() }))

registerGermanUiForTests()

const invoice = (claims: Invoice['warranty_claims']) =>
  ({
    workshop_order_id: 'wo-1',
    warranty_claims: claims,
    items: [
      { id: 'i1', description: 'Wasserpumpe', warranty_claim_id: 'c1' },
      { id: 'i2', description: 'Dichtung', warranty_claim_id: 'c2' },
    ],
  }) as unknown as Invoice

function show(value: Invoice, permissions: string[] = ['warranty_claim.read']) {
  vi.mocked(useAccess).mockReturnValue(toAccess({ permissions, uiProfile: 'STANDARD', permissionsVersion: 't' }))
  return render(
    <MemoryRouter>
      <InvoiceWarrantyClaimsCard invoice={value} />
    </MemoryRouter>,
  )
}

afterEach(cleanup)

describe('InvoiceWarrantyClaimsCard (AUT-4228)', () => {
  const claims: Invoice['warranty_claims'] = [
    { id: 'c1', type: 'GARANTIE', external_reference: 'HER-1' },
    { id: 'c2', type: 'KULANZ' },
  ]

  it('links each claim with its reference and lines', () => {
    show(invoice(claims))

    expect(screen.getByRole('link', { name: 'Garantie · HER-1' })).toHaveAttribute(
      'href',
      '/workshop/orders/wo-1/garantie-kulanz?claim=c1',
    )
    expect(screen.getByRole('link', { name: 'Kulanz · ohne Herstellerreferenz' })).toHaveAttribute(
      'href',
      '/workshop/orders/wo-1/garantie-kulanz?claim=c2',
    )
    expect(screen.getByText('Wasserpumpe')).toBeInTheDocument()
    expect(screen.getByText('Dichtung')).toBeInTheDocument()
  })

  it('names the claims without a link when the member may not open them', () => {
    show(invoice(claims), [])

    expect(screen.getByText('Garantie · HER-1')).toBeInTheDocument()
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
  })

  it('loads the workshop texts itself instead of showing translation keys', async () => {
    i18n.removeResourceBundle('de', 'workshop')

    const { container } = show(invoice(claims))

    expect(container.textContent).not.toContain('warranty.type')
    expect(await screen.findByRole('link', { name: 'Garantie · HER-1' })).toBeInTheDocument()
    expect(container.textContent).not.toContain('warranty.type')
  })

  it('shows nothing on an invoice without a claim', () => {
    const { container } = show(invoice(undefined))

    expect(container).toBeEmptyDOMElement()
  })
})
