import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useForm } from 'react-hook-form'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import type { Customer } from '@/api/types'
import { Form } from '@/components/ui/form'
import { registerGermanUiForTests } from '@/test/german-ui'
import { CustomerPaymentTermsFields } from './CustomerPaymentTermsFields'

let role: Parameters<typeof accessForRole>[0] = 'ADMIN'
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(role) }))

function Harness({ values, onSubmit = vi.fn() }: { values: Partial<Customer>; onSubmit?: (value: Partial<Customer>) => void }) {
  const form = useForm<Partial<Customer>>({ defaultValues: values })
  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit(onSubmit)}>
        <CustomerPaymentTermsFields control={form.control} isEdit />
        <button type="submit">save</button>
      </form>
    </Form>
  )
}

registerGermanUiForTests()

describe('customer payment fields (AUT-4520)', () => {
  beforeEach(() => {
    role = 'ADMIN'
  })
  afterEach(cleanup)

  it('shows the days only on account', () => {
    render(<Harness values={{ payment_mode: 'ON_ACCOUNT' }} />)
    expect(screen.getByLabelText('Zahlungsziel (Tage)')).toBeInTheDocument()
    cleanup()

    render(<Harness values={{ payment_mode: 'IMMEDIATE' }} />)
    expect(screen.queryByLabelText('Zahlungsziel (Tage)')).not.toBeInTheDocument()
    expect(screen.getByLabelText('Kreditlimit (€, brutto)')).toHaveAttribute('placeholder', 'Kein Limit')
  })

  it('rejects an amount that is not a positive number', async () => {
    const onSubmit = vi.fn()
    render(<Harness values={{ payment_mode: 'ON_ACCOUNT' }} onSubmit={onSubmit} />)
    fireEvent.change(screen.getByLabelText('Kreditlimit (€, brutto)'), { target: { value: '-5' } })
    fireEvent.click(screen.getByRole('button', { name: 'save' }))

    expect(await screen.findByText('Betrag wie 2000,00 eingeben.')).toBeInTheDocument()
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it('shows nothing to sales staff', () => {
    role = 'SALES'
    render(<Harness values={{ payment_mode: 'ON_ACCOUNT' }} />)
    expect(screen.queryByLabelText('Kreditlimit (€, brutto)')).not.toBeInTheDocument()
  })

  it('takes a parts discount from 0 to 100 percent (AUT-3381)', async () => {
    const onSubmit = vi.fn()
    render(<Harness values={{ payment_mode: 'ON_ACCOUNT' }} onSubmit={onSubmit} />)
    fireEvent.change(screen.getByLabelText('Teilerabatt (%)'), { target: { value: '150' } })
    fireEvent.click(screen.getByRole('button', { name: 'save' }))

    expect(await screen.findByText('Bitte 0 bis 100 eingeben.')).toBeInTheDocument()
    expect(onSubmit).not.toHaveBeenCalled()
  })
})
