import { act, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import * as customersApi from '@/api/customers'
import { registerGermanUiForTests } from '@/test/german-ui'
import { useCustomerDeleteHandler } from './use-customer-delete-handler'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('@/api/customers')
const access = vi.hoisted(() => ({ permissions: new Set<string>() }))
vi.mock('@/access/use-access', () => ({ useAccess: () => ({ ready: true, permissions: access.permissions }) }))

registerGermanUiForTests()

function mockDelete(mutateAsync: (id: string) => Promise<unknown>) {
  vi.mocked(customersApi.useDeleteCustomer).mockReturnValue({ mutateAsync } as unknown as ReturnType<
    typeof customersApi.useDeleteCustomer
  >)
}

describe('useCustomerDeleteHandler', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.clearAllMocks()
    access.permissions.clear()
  })

  it('deletes without calling browser confirm() and notifies onDeleted', async () => {
    const windowConfirm = vi.spyOn(window, 'confirm')
    const onDeleted = vi.fn()
    const mutateAsync = vi.fn().mockResolvedValue(undefined)
    mockDelete(mutateAsync)

    const { result } = renderHook(() => useCustomerDeleteHandler({ onDeleted }))
    await act(() => result.current('cust-1'))

    expect(windowConfirm).not.toHaveBeenCalled()
    expect(mutateAsync).toHaveBeenCalledWith('cust-1')
    expect(onDeleted).toHaveBeenCalledTimes(1)
  })

  it('explains a 409 caused by vehicle parties with the translated stable code', async () => {
    mockDelete(() =>
      Promise.reject(
        Object.assign(new Error('Customer cannot be deleted while vehicle parties reference it.'), {
          data: {
            code: 'CUSTOMER_HAS_VEHICLE_PARTIES',
            message: 'Customer cannot be deleted while vehicle parties reference it.',
          },
        }),
      ),
    )
    const { result } = renderHook(() => useCustomerDeleteHandler())

    await act(() => result.current('cust-1'))

    expect(toast.error).toHaveBeenCalledWith(
      'Dieser Kunde ist noch einem Fahrzeug zugeordnet. Beenden Sie zuerst die Zuordnung.',
    )
  })

  it('names block or GDPR erasure, not archive, for a customer with references', async () => {
    access.permissions.add('customer.erase')
    mockDelete(() =>
      Promise.reject(
        Object.assign(new Error('Customer cannot be deleted because it has linked orders, invoices or tyre sets.'), {
          data: { code: 'CUSTOMER_HAS_ACTIVE_REFERENCES', message: 'Customer cannot be deleted.' },
        }),
      ),
    )
    const { result } = renderHook(() => useCustomerDeleteHandler())

    await act(() => result.current('cust-1'))

    expect(toast.error).toHaveBeenCalledWith(
      'Dieser Kunde hat verknüpfte Aufträge, Rechnungen oder Reifensätze und kann nicht gelöscht werden. Sperren Sie ihn (Vollsperre) oder nutzen Sie die DSGVO-Löschung (Kundenakte, „Datenschutz“).',
    )
  })

  it('tells a role without erasure to ask an administrator for a customer with references', async () => {
    mockDelete(() =>
      Promise.reject(Object.assign(new Error('refused'), { data: { code: 'CUSTOMER_HAS_ACTIVE_REFERENCES' } })),
    )
    const { result } = renderHook(() => useCustomerDeleteHandler())

    await act(() => result.current('cust-1'))

    expect(toast.error).toHaveBeenCalledWith('Verknüpfte Aufträge, Rechnungen oder Reifensätze. Bitte Administrator fragen.')
  })

  it('shows the generic delete failure when the error carries no stable code', async () => {
    mockDelete(() => Promise.reject(new Error('Network down')))
    const { result } = renderHook(() => useCustomerDeleteHandler())

    await act(() => result.current('cust-1'))

    expect(toast.error).toHaveBeenCalledWith(expect.any(String))
    expect(toast.error).not.toHaveBeenCalledWith('Network down')
  })
})
