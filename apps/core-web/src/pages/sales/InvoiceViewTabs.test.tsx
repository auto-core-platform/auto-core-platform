import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import { registerGermanUiForTests } from '@/test/german-ui'
import { InvoiceBacklogSwitch, InvoiceViewTabs } from './InvoiceViewTabs'

const billable = vi.hoisted(() => ({ data: {} as Record<string, unknown> }))
const useUnbilledDeliveries = vi.hoisted(() => vi.fn())
vi.mock('@/api/invoice-backlog', () => ({
  useBillableOrders: () => ({ data: billable.data, isError: false }),
  useUnbilledDeliveries,
}))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole('ADMIN') }))
vi.mock('./InvoiceBacklogPanel', () => ({ InvoiceBacklogPanel: () => null }))

registerGermanUiForTests()

describe('InvoiceViewTabs (AUT-2457)', () => {
  it('WHEN orders wait for an invoice THEN the list tab is active and Abzurechnen (n) stays selectable', () => {
    const onChange = vi.fn()
    render(<InvoiceViewTabs view="list" onChange={onChange} backlogTotal={7} />)
    expect(screen.getByTestId('invoice-tab-list').getAttribute('data-state')).toBe('active')
    const backlog = screen.getByTestId('invoice-tab-backlog')
    expect(backlog.textContent).toBe('Abzurechnen (7)')
    fireEvent.mouseDown(backlog)
    expect(onChange).toHaveBeenCalledWith('backlog')
  })

  it('WHEN nothing waits for an invoice THEN no tabs render', () => {
    render(<InvoiceViewTabs view="list" onChange={vi.fn()} backlogTotal={0} />)
    expect(screen.queryByTestId('invoice-view-tabs')).toBeNull()
  })
})

describe('InvoiceBacklogSwitch with deliveries (AUT-4530)', () => {
  const delivered = {
    recipient_customer_id: 'cust-1', customer_name: 'Muster GmbH', site_id: 'site-1', site_name: 'Wien', month: '2026-10',
    delivery_count: 2, net: '100.00', gross: '120.00', oldest_delivery_date: '2026-10-05', age_days: 28, month_finished: true,
  }
  beforeEach(() => {
    useUnbilledDeliveries.mockReset()
    useUnbilledDeliveries.mockReturnValue({ data: { groups: [delivered], page: 1, page_count: 1, group_count: 1 }, isError: false, isPending: false })
  })
  const show = (path = '/sales/invoices') =>
    render(<MemoryRouter initialEntries={[path]}><InvoiceBacklogSwitch>invoice list</InvoiceBacklogSwitch></MemoryRouter>)

  it('WHEN only deliveries wait THEN their tab stands beside the list without "Abzurechnen" and only the open tab loads them', () => {
    billable.data = { total: 0, unbilled_delivery_total: 2 }
    show()
    expect(screen.queryByTestId('invoice-tab-backlog')).toBeNull()
    expect(screen.queryByTestId('unbilled-deliveries')).toBeNull()
    const tab = screen.getByTestId('invoice-tab-delivered')
    expect(tab.textContent).toBe('Geliefert, nicht abgerechnet (2)')
    expect(useUnbilledDeliveries).not.toHaveBeenCalled()

    fireEvent.mouseDown(tab)

    expect(useUnbilledDeliveries).toHaveBeenCalledWith(1)
    expect(screen.getByTestId('unbilled-deliveries')).toHaveTextContent('Muster GmbH')
    expect(screen.queryByText('invoice list')).toBeNull()
  })

  it('WHEN the link names the view THEN the tab is open, and without deliveries the list shows', () => {
    billable.data = { total: 0, unbilled_delivery_total: 2 }
    const linked = show('/sales/invoices?view=delivered')
    expect(screen.getByTestId('unbilled-deliveries')).toBeInTheDocument()
    linked.unmount()
    billable.data = { total: 0 }
    show('/sales/invoices?view=delivered')
    expect(screen.getByText('invoice list')).toBeInTheDocument()
    expect(screen.queryByTestId('invoice-view-tabs')).toBeNull()
  })
})
