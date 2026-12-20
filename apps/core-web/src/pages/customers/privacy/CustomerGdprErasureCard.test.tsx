import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'

import * as accessHook from '@/access/use-access'
import * as customersApi from '@/api/customers'
import { accessForRole } from '@/access/test-access'
import { registerGermanUiForTests } from '@/test/german-ui'
import { CustomerGdprErasureCard, CustomerGdprErasureDialog } from './CustomerGdprErasureCard'

vi.mock('@/access/use-access', () => ({ useAccess: vi.fn() }))
vi.mock('@/api/customers', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/customers')>()
  return {
    ...actual,
    useCustomerErasureStatus: vi.fn(),
    useRequestCustomerErasure: vi.fn(),
    useCompleteErasureResponseTask: vi.fn(),
    useEraseCustomer: vi.fn(),
  }
})

registerGermanUiForTests()

function setupMutations(overrides: {
  requestMutate?: ReturnType<typeof vi.fn>
  completeMutate?: ReturnType<typeof vi.fn>
  eraseMutate?: ReturnType<typeof vi.fn>
} = {}) {
  vi.mocked(customersApi.useRequestCustomerErasure).mockReturnValue({
    mutateAsync: overrides.requestMutate ?? vi.fn().mockResolvedValue({}),
    isPending: false,
  } as unknown as ReturnType<typeof customersApi.useRequestCustomerErasure>)
  vi.mocked(customersApi.useCompleteErasureResponseTask).mockReturnValue({
    mutateAsync: overrides.completeMutate ?? vi.fn().mockResolvedValue({}),
    isPending: false,
  } as unknown as ReturnType<typeof customersApi.useCompleteErasureResponseTask>)
  vi.mocked(customersApi.useEraseCustomer).mockReturnValue({
    mutateAsync: overrides.eraseMutate ?? vi.fn().mockResolvedValue({ id: 'cust-1', erased: true }),
    isPending: false,
  } as unknown as ReturnType<typeof customersApi.useEraseCustomer>)
}

describe('CustomerGdprErasureCard & Dialog (AUT-2819)', () => {
  afterEach(() => {
    vi.clearAllMocks()
  })

  it('hides the card for non-admin roles without customer.erase', () => {
    vi.mocked(accessHook.useAccess).mockReturnValue(accessForRole('SALES'))
    vi.mocked(customersApi.useCustomerErasureStatus).mockReturnValue({
      data: undefined,
      isLoading: false,
      isError: false,
      error: null,
      refetch: vi.fn(),
    } as unknown as ReturnType<typeof customersApi.useCustomerErasureStatus>)
    setupMutations()

    const { container } = render(
      <MemoryRouter>
        <CustomerGdprErasureCard customerId='cust-1' />
      </MemoryRouter>,
    )
    expect(container.firstChild).toBeNull()
  })

  it('shows blockers, count, sum, disabled confirm button with reason, and offers Löschung vormerken', async () => {
    vi.mocked(accessHook.useAccess).mockReturnValue(accessForRole('ADMIN'))
    const requestMutate = vi.fn().mockResolvedValue({})
    setupMutations({ requestMutate })
    vi.mocked(customersApi.useCustomerErasureStatus).mockReturnValue({
      data: {
        customerId: 'cust-1',
        state: 'BLOCKED',
        erased: false,
        erasureRequestedAt: null,
        erasureResponseDueAt: null,
        erasureResponseCompletedAt: null,
        countryIso: 'AT',
        retentionYears: 7,
        blockers: {
          blocked: true,
          totalCount: 2,
          totalAmount: '15759.36',
          currency: 'EUR',
          items: [
            {
              category: 'OPEN_INVOICE',
              id: 'inv-1',
              reference: 'RE-2026-0001',
              amount: '15759.36',
              currency: 'EUR',
            },
            {
              category: 'OPEN_WORKSHOP_ORDER',
              id: 'wo-1',
              reference: 'WO-2026-0062',
              amount: null,
              currency: null,
            },
          ],
          countsByCategory: { OPEN_INVOICE: 1, OPEN_WORKSHOP_ORDER: 1 },
        },
        tasks: [],
      },
      isLoading: false,
      isError: false,
      error: null,
      refetch: vi.fn(),
    } as unknown as ReturnType<typeof customersApi.useCustomerErasureStatus>)

    render(
      <MemoryRouter>
        <CustomerGdprErasureDialog customerId='cust-1' open onOpenChange={vi.fn()} />
      </MemoryRouter>,
    )

    expect(screen.getByTestId('gdpr-erasure-blocked-summary')).toHaveTextContent('2')
    expect(screen.getByTestId('gdpr-erasure-blockers-list')).toHaveTextContent('RE-2026-0001')
    expect(screen.getByTestId('gdpr-erasure-blockers-list')).toHaveTextContent('WO-2026-0062')
    expect(screen.getByTestId('gdpr-erasure-confirm-btn')).toBeDisabled()
    expect(screen.getByText('Offene Vorgänge verhindern die sofortige Löschung')).toBeInTheDocument()

    fireEvent.click(screen.getByTestId('gdpr-erasure-request-btn'))
    await waitFor(() => expect(requestMutate).toHaveBeenCalledTimes(1))
  })

  it('shows READY_FOR_ERASURE banner and requires human confirmation to erase', async () => {
    vi.mocked(accessHook.useAccess).mockReturnValue(accessForRole('ADMIN'))
    const eraseMutate = vi.fn().mockResolvedValue({ id: 'cust-1', erased: true })
    setupMutations({ eraseMutate })
    vi.mocked(customersApi.useCustomerErasureStatus).mockReturnValue({
      data: {
        customerId: 'cust-1',
        state: 'READY_FOR_ERASURE',
        erased: false,
        erasureRequestedAt: '2026-12-01T10:00:00.000Z',
        erasureResponseDueAt: '2027-01-01T10:00:00.000Z',
        erasureResponseCompletedAt: null,
        countryIso: 'AT',
        retentionYears: 7,
        blockers: {
          blocked: false,
          totalCount: 0,
          totalAmount: '0.00',
          currency: 'EUR',
          items: [],
          countsByCategory: {},
        },
        tasks: [
          { kind: 'REPLY_TO_CUSTOMER', dueAt: '2027-01-01T10:00:00.000Z', completedAt: null },
          { kind: 'ERASURE_READY_FOR_CONFIRMATION', dueAt: null, completedAt: null },
        ],
      },
      isLoading: false,
      isError: false,
      error: null,
      refetch: vi.fn(),
    } as unknown as ReturnType<typeof customersApi.useCustomerErasureStatus>)

    render(
      <MemoryRouter>
        <CustomerGdprErasureDialog customerId='cust-1' open onOpenChange={vi.fn()} />
      </MemoryRouter>,
    )

    expect(screen.getByTestId('gdpr-ready-banner')).toHaveTextContent('Löschung jetzt möglich')
    expect(screen.getByTestId('gdpr-marketing-locked-badge')).toHaveTextContent('Werbung gesperrt')
    expect(screen.getByTestId('gdpr-erasure-reply-task')).toBeInTheDocument()
    expect(eraseMutate).not.toHaveBeenCalled()

    fireEvent.click(screen.getByTestId('gdpr-erasure-confirm-btn'))
    await waitFor(() => expect(eraseMutate).toHaveBeenCalledTimes(1))
  })
})
