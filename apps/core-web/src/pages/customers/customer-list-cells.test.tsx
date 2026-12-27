import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { Customer } from '@/api/types'
import { CustomerNameCell } from './customer-list-cells'

const customer = { id: 'c1', type: 'PRIVATE', first_name: 'Erika', last_name: 'Musterfrau' } as Customer

describe('CustomerNameCell search hit (AUT-3527)', () => {
  it('shows the matching custom field under the name', () => {
    render(<CustomerNameCell customer={customer} searchHit="Flotte: Fuhrpark West" />)

    expect(screen.getByText('Erika Musterfrau').closest('div')?.parentElement?.textContent).toBe('Erika MusterfrauFlotte: Fuhrpark West')
  })
})
