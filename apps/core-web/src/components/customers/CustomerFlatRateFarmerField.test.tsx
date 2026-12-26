import { cleanup, render, screen } from '@testing-library/react'
import { useForm } from 'react-hook-form'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import type { Customer } from '@/api/types'
import { Form } from '@/components/ui/form'
import { initI18n } from '@/lib/i18n'
import { CustomerFlatRateFarmerField } from './CustomerFlatRateFarmerField'

function Harness({ companyCountry }: { companyCountry: string }) {
  const form = useForm<Partial<Customer>>({ defaultValues: {} })
  return (
    <Form {...form}>
      <CustomerFlatRateFarmerField control={form.control} companyCountry={companyCountry} />
    </Form>
  )
}

describe('CustomerFlatRateFarmerField (AUT-644)', () => {
  beforeEach(() => initI18n())
  afterEach(cleanup)

  it('is offered, unchecked, to a German tenant', () => {
    render(<Harness companyCountry='DE' />)

    expect(screen.getByRole('checkbox')).not.toBeChecked()
  })

  it('is not offered to an Austrian tenant', () => {
    render(<Harness companyCountry='AT' />)

    expect(screen.queryByRole('checkbox')).toBeNull()
  })
})
