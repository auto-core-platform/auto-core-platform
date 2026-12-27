import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it } from 'vitest'

import { i18n, ensureNamespaceLoaded } from '@/lib/i18n'
import { deCustomers } from '@/test/de-customers'
import { ReturnToDraftLink } from './ReturnToDraftLink'

const renderAt = async (returnTo: string | null) => {
  await i18n.changeLanguage('de')
  await ensureNamespaceLoaded('customers')
  const search = returnTo === null ? '' : `?returnTo=${encodeURIComponent(returnTo)}`
  return render(
    <MemoryRouter initialEntries={[`/customers/cust-1${search}`]}>
      <ReturnToDraftLink />
    </MemoryRouter>,
  )
}

describe('ReturnToDraftLink (AUT-3329)', () => {
  it('leads back to the invoice draft', async () => {
    await renderAt('/sales/invoices/inv-1/edit')

    expect(screen.getByRole('link', { name: deCustomers.detail.backToDraft })).toHaveAttribute(
      'href',
      '/sales/invoices/inv-1/edit',
    )
  })

  it.each([null, '//evil.example/sales/invoices/1', '/settings'])('shows nothing for %s', async (returnTo) => {
    await renderAt(returnTo)

    expect(screen.queryByRole('link')).not.toBeInTheDocument()
  })
})
