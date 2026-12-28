import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import { useAccess } from '@/access/use-access'
import { useWorkshopOrderEstimate } from '@/api/workshop-estimates'
import { InvoiceOverrunWarning } from './InvoiceOverrunWarning'

vi.mock('@/access/use-access', () => ({ useAccess: vi.fn() }))
vi.mock('@/api/workshop-estimates', () => ({ useWorkshopOrderEstimate: vi.fn() }))

const accessMock = vi.mocked(useAccess)
const estimateMock = vi.mocked(useWorkshopOrderEstimate)

function estimateWithNotice(requiresCustomerNotice: boolean) {
  return {
    data: {
      overrun_warning: {
        current_total_gross: '270.00',
        approved_total_gross: '216.00',
        requires_customer_notice: requiresCustomerNotice,
      },
    },
  } as unknown as ReturnType<typeof useWorkshopOrderEstimate>
}

/** An overrun the customer was told about at an earlier total, and which has moved since. */
function estimateNoticedAtEarlierTotal() {
  return {
    data: {
      overrun_warning: {
        current_total_gross: '282.00',
        approved_total_gross: '192.00',
        notified_at: '2026-10-13T09:00:00.000Z',
        notified_amount_gross: '246.00',
        requires_customer_notice: true,
      },
    },
  } as unknown as ReturnType<typeof useWorkshopOrderEstimate>
}

describe('InvoiceOverrunWarning', () => {
  beforeEach(() => {
    accessMock.mockReturnValue(accessForRole('SALES'))
    estimateMock.mockReturnValue(estimateWithNotice(true))
  })

  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
  })

  it('warns while an invoice draft can be issued and the customer has not been told, and says the invoice can still be issued', () => {
    render(<InvoiceOverrunWarning orderId="order-1" canIssueInvoice />)

    expect(screen.getByTestId('invoice-overrun-warning')).toBeInTheDocument()
    expect(screen.getByText(/Der Kunde wurde noch nicht über die Abweichung informiert/)).toBeInTheDocument()
    expect(screen.getByText(/Die Rechnung kann trotzdem ausgestellt werden/)).toBeInTheDocument()
  })

  it('warns accounting too, which reads estimates but does not manage them (AUT-3896)', () => {
    accessMock.mockReturnValue(accessForRole('ACCOUNTING'))

    render(<InvoiceOverrunWarning orderId="order-1" canIssueInvoice />)

    expect(screen.getByTestId('invoice-overrun-warning')).toBeInTheDocument()
  })

  it('stays hidden for a role that cannot read estimates, and does not request the estimate', () => {
    accessMock.mockReturnValue(accessForRole('TECH'))

    render(<InvoiceOverrunWarning orderId="order-1" canIssueInvoice />)

    expect(screen.queryByTestId('invoice-overrun-warning')).toBeNull()
    expect(estimateMock).not.toHaveBeenCalled()
  })

  it('stays hidden when no invoice draft can be issued, and does not request the estimate', () => {
    render(<InvoiceOverrunWarning orderId="order-1" canIssueInvoice={false} />)

    expect(screen.queryByTestId('invoice-overrun-warning')).toBeNull()
    expect(estimateMock).not.toHaveBeenCalled()
  })

  it('says the customer was told an earlier amount when the total has moved since, and never that they were not told', () => {
    estimateMock.mockReturnValue(estimateNoticedAtEarlierTotal())

    render(<InvoiceOverrunWarning orderId="order-1" canIssueInvoice />)

    expect(screen.getByText(/Der Kunde wurde über/)).toBeInTheDocument()
    expect(screen.getByText(/muss erneut informiert werden/)).toBeInTheDocument()
    expect(screen.queryByText(/noch nicht über die Abweichung/)).toBeNull()
  })

  it('stays hidden once the customer has been told about the current total', () => {
    estimateMock.mockReturnValue(estimateWithNotice(false))

    render(<InvoiceOverrunWarning orderId="order-1" canIssueInvoice />)

    expect(screen.queryByTestId('invoice-overrun-warning')).toBeNull()
  })
})
