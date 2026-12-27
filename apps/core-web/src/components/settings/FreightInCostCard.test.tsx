import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as siteApi from '@/api/site-admin'
import { initI18n } from '@/lib/i18n'
import { FreightInCostCard } from './FreightInCostCard'

vi.mock('@/api/site-admin')

const mutateAsync = vi.fn().mockResolvedValue({})
const entity = (freight_in_inventory_cost: boolean) =>
  ({ id: 'le-1', freight_in_inventory_cost }) as unknown as siteApi.LegalEntityRecord

describe('FreightInCostCard (AUT-3275)', () => {
  beforeEach(async () => {
    await initI18n()
    vi.mocked(siteApi.useUpdateLegalEntity).mockReturnValue({ mutateAsync, isPending: false } as never)
  })
  afterEach(cleanup)

  it('shows the switch of the legal entity and saves when switched off', () => {
    render(<FreightInCostCard entity={entity(true)} onSaved={vi.fn()} />)

    const box = screen.getByRole('checkbox')
    expect(box).toBeChecked()
    fireEvent.click(box)
    expect(mutateAsync).toHaveBeenCalledWith({ id: 'le-1', freightInInventoryCost: false })
  })
})
