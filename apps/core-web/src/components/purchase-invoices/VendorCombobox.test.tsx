import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { VendorCombobox } from './VendorCombobox'

const vendors = [
  { id: 'v-active', name: 'Aktiv Teile', is_active: true },
  { id: 'v-former', name: 'Ehemals Parts', is_active: false },
]

vi.mock('@/api/vendors', () => ({ useVendors: vi.fn(() => ({ data: { data: vendors } })) }))
vi.mock('@/lib/i18n', () => ({ ensureNamespaceLoaded: vi.fn() }))

afterEach(cleanup)

describe('VendorCombobox (AUT-1835)', () => {
  it('WHEN used for a new document THEN inactive vendors are not offered', () => {
    render(<VendorCombobox onChange={vi.fn()} />)
    fireEvent.click(screen.getByRole('combobox'))
    expect(screen.getByText('Aktiv Teile')).toBeInTheDocument()
    expect(screen.queryByText('Ehemals Parts')).toBeNull()
  })

  it('WHEN an inactive vendor is already selected THEN it stays shown', () => {
    render(<VendorCombobox value="v-former" onChange={vi.fn()} />)
    expect(screen.getByRole('combobox')).toHaveTextContent('Ehemals Parts')
  })

  it('WHEN used as a list filter THEN inactive vendors can still be picked', () => {
    render(<VendorCombobox onChange={vi.fn()} clearLabel="Alle" onClear={vi.fn()} />)
    fireEvent.click(screen.getByRole('combobox'))
    expect(screen.getByText('Ehemals Parts')).toBeInTheDocument()
  })
})
