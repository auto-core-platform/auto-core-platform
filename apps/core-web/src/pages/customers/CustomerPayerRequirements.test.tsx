import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'

import * as customersApi from '@/api/customers'
import { i18n } from '@/lib/i18n'
import deCustomers from '../../../../../locales/de/customers.json'
import { CustomerPayerRequirements } from './CustomerPayerRequirements'

vi.mock('@/api/customers')
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const texts = deCustomers.payerRequirements

describe('payer requirements of a customer (AUT-4588)', () => {
  const mutateAsync = vi.fn()

  beforeEach(async () => {
    vi.clearAllMocks()
    i18n.addResourceBundle('de', 'customers', deCustomers, true, true)
    await i18n.changeLanguage('de')
    mutateAsync.mockResolvedValue({})
    vi.mocked(customersApi.useUpdateCustomer).mockReturnValue({ mutateAsync, isPending: false } as never)
  })

  afterEach(cleanup)

  it('saves both requirements once one changed', async () => {
    render(<CustomerPayerRequirements customerId='cust-2' orderNumber={false} approval={false} />)
    const save = screen.getByRole('button', { name: texts.save })
    expect(save).toBeDisabled()

    fireEvent.click(screen.getByLabelText(texts.orderNumber))
    fireEvent.click(save)

    await waitFor(() =>
      expect(mutateAsync).toHaveBeenCalledWith({
        id: 'cust-2',
        data: { requires_order_number: true, requires_approval: false },
        seen: expect.any(Object),
      }),
    )
    expect(toast.success).toHaveBeenCalledWith(texts.saved)
  })

  it('reports a failed save', async () => {
    mutateAsync.mockRejectedValue(new Error('boom'))
    render(<CustomerPayerRequirements customerId='cust-2' orderNumber approval />)

    fireEvent.click(screen.getByLabelText(texts.approval))
    fireEvent.click(screen.getByRole('button', { name: texts.save }))

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(texts.saveFailed))
  })
})
