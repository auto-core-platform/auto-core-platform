import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as siteApi from '@/api/site-admin'
import { initI18n } from '@/lib/i18n'
import { CoreValueTaxationCard } from './CoreValueTaxationCard'

vi.mock('@/api/site-admin')

const mutateAsync = vi.fn().mockResolvedValue({})
const entity = (country_iso: 'AT' | 'DE') =>
  ({ id: 'le-1', country_iso, at_core_value_taxation: false }) as unknown as siteApi.LegalEntityRecord

describe('CoreValueTaxationCard (AUT-644)', () => {
  beforeEach(async () => {
    await initI18n()
    vi.mocked(siteApi.useUpdateLegalEntity).mockReturnValue({ mutateAsync, isPending: false } as never)
  })
  afterEach(cleanup)

  it('is off by default for an Austrian entity and saves when switched on', () => {
    render(<CoreValueTaxationCard entity={entity('AT')} onSaved={vi.fn()} />)

    const box = screen.getByRole('checkbox')
    expect(box).not.toBeChecked()
    fireEvent.click(box)
    expect(mutateAsync).toHaveBeenCalledWith({ id: 'le-1', atCoreValueTaxation: true })
  })

  it('does not exist for a German entity', () => {
    render(<CoreValueTaxationCard entity={entity('DE')} onSaved={vi.fn()} />)

    expect(screen.queryByRole('checkbox')).toBeNull()
  })
})
