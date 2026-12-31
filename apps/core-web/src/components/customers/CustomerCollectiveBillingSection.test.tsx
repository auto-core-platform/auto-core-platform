import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'

import { accessForRole } from '@/access/test-access'
import * as customersApi from '@/api/customers'
import { deCustomers } from '@/test/de-customers'
import { CustomerCollectiveBillingSection } from './CustomerCollectiveBillingSection'

const session = vi.hoisted(() => ({ role: 'ACCOUNTING' as 'SALES' | 'ACCOUNTING' }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(session.role) }))
vi.mock('@/api/customers')
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }))

const T = deCustomers.collectiveBilling

describe('CustomerCollectiveBillingSection (AUT-4526)', () => {
  const mutateAsync = vi.fn()

  beforeEach(() => {
    vi.clearAllMocks()
    session.role = 'ACCOUNTING'
    mutateAsync.mockResolvedValue({ id: 'cust-1' })
    vi.mocked(customersApi.useUpdateCustomerCollectiveBilling).mockReturnValue({ mutateAsync, isPending: false } as never)
  })

  afterEach(cleanup)

  it('lets accounting switch the setting on', async () => {
    render(<CustomerCollectiveBillingSection customerId='cust-1' enabled={false} />)
    const save = screen.getByRole('button', { name: T.save })
    expect(save).toBeDisabled()

    fireEvent.click(screen.getByRole('checkbox', { name: T.label }))
    fireEvent.click(save)

    await waitFor(() =>
      expect(mutateAsync).toHaveBeenCalledWith({
        id: 'cust-1',
        data: { counter_collective_billing: true },
        seen: { counter_collective_billing: false },
      }),
    )
    expect(toast.success).toHaveBeenCalledWith(T.saved)
  })

  it('reports a failed save and keeps the entry', async () => {
    mutateAsync.mockRejectedValue(new Error('boom'))
    render(<CustomerCollectiveBillingSection customerId='cust-1' enabled />)

    fireEvent.click(screen.getByRole('checkbox', { name: T.label }))
    fireEvent.click(screen.getByRole('button', { name: T.save }))

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(T.saveFailed))
    expect(screen.getByRole('checkbox', { name: T.label })).not.toBeChecked()
  })

  it.each([
    [true, deCustomers.conflict.yes],
    [false, deCustomers.conflict.no],
  ])('shows sales the stored value %s as text only', (enabled, text) => {
    session.role = 'SALES'
    render(<CustomerCollectiveBillingSection customerId='cust-1' enabled={enabled} />)

    const section = within(screen.getByTestId('customer-collective-billing-readonly'))
    expect(section.getByText(T.label)).toBeInTheDocument()
    expect(section.getByText(text)).toBeInTheDocument()
    expect(section.getByRole('button', { name: T.readOnlyHintLabel })).toBeInTheDocument()
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: T.save })).not.toBeInTheDocument()
  })
})
