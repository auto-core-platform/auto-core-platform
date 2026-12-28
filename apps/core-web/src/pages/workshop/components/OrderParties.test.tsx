import { accessForRole } from '@/access/test-access'
import type { FixtureRole } from '@/access/role-permissions'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import { useCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import enWorkshop from '../../../../../../locales/en/workshop.json'
import { deWorkshop } from '@/test/de-workshop'
import { i18n } from '@/lib/i18n'
import { createHttpError } from '@/lib/error-utils'
import * as workshopApi from '@/api/workshop'
import * as customersApi from '@/api/customers'
import { OrderBillToField, OrderPartiesSummary } from './OrderParties'

vi.mock('@/api/workshop')
vi.mock('@/api/customers')
const authState = vi.hoisted(() => ({ role: 'ADMIN' as string }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(authState.role as FixtureRole) }))
vi.mock('@/api/auth-session', () => ({ useAuthSession: () => ({ data: { activeRole: authState.role } }) }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const LEASING = {
  id: 'cust-2',
  type: 'COMPANY',
  company_name: 'Leasing Beispiel GmbH',
  first_name: 'Lea',
  last_name: 'Sing',
}

function order(overrides: Record<string, unknown> = {}) {
  return {
    id: 'wo-1',
    status: 'INTAKE',
    customer_id: 'cust-1',
    bill_to_customer_id: null,
    bill_to_customer: null,
    ...overrides,
  } as never
}

const withBillTo = { bill_to_customer_id: 'cust-2', bill_to_customer: LEASING }

describe('order parties (AUT-638)', () => {
  const mutateAsync = vi.fn()

  it('WHEN a company payer lacks address and UID THEN the order says so (AUT-4623)', () => {
    render(<OrderBillToField order={order(withBillTo)} />)

    expect(screen.getByTestId('payer-missing')).toHaveTextContent(
      deWorkshop.payer.missing.replace('{{fields}}', `${deWorkshop.payer.missingAddress}, ${deWorkshop.payer.missingVatId}`),
    )
  })

  it('WHEN the ordering company pays and lacks the UID THEN the order says so (AUT-4623)', () => {
    const company = { ...LEASING, id: 'cust-1', address_street: 'Teststraße 1', address_zip: '1010', address_city: 'Wien' }
    render(<OrderBillToField order={order({ customer: company })} />)

    expect(screen.getByTestId('payer-missing')).toHaveTextContent(
      deWorkshop.payer.missing.replace('{{fields}}', deWorkshop.payer.missingVatId),
    )
  })

  beforeEach(async () => {
    vi.clearAllMocks()
    i18n.addResourceBundle('en', 'workshop', enWorkshop, true, true)
    await i18n.changeLanguage('de')
    mutateAsync.mockResolvedValue({ id: 'wo-1' })
    vi.mocked(workshopApi.useUpdateWorkshopOrder).mockReturnValue({ mutateAsync, isPending: false } as never)
    vi.mocked(customersApi.useCustomers).mockReturnValue({
      data: { data: [{ id: 'cust-1', type: 'PRIVATE', first_name: 'Max', last_name: 'Muster' }, LEASING] },
      isLoading: false,
    } as never)
  })

  afterEach(async () => {
    authState.role = 'ADMIN'
    cleanup()
    await i18n.changeLanguage('de')
  })

  describe('estimate summary', () => {
    it('shows Auftraggeber and Rechnungsempfänger in German', () => {
      render(<OrderPartiesSummary order={order(withBillTo)} customerName='Max Muster' />)

      expect(screen.getByText(deWorkshop.orderParties.orderingCustomer)).toBeInTheDocument()
      expect(screen.getByText(deWorkshop.orderParties.billTo)).toBeInTheDocument()
      expect(screen.getByTestId('order-parties-ordering')).toHaveTextContent('Max Muster')
      expect(screen.getByTestId('order-parties-bill-to')).toHaveTextContent('Leasing Beispiel GmbH')
    })

    it('shows both labels in English', async () => {
      await i18n.changeLanguage('en')
      render(<OrderPartiesSummary order={order(withBillTo)} customerName='Max Muster' />)

      expect(screen.getByText('Ordering customer')).toBeInTheDocument()
      expect(screen.getByText('Bill-to customer')).toBeInTheDocument()
    })

    it('renders nothing without a bill-to customer (behaves as before)', () => {
      const { container } = render(<OrderPartiesSummary order={order()} customerName='Max Muster' />)
      expect(container).toBeEmptyDOMElement()
    })
  })

  /** "Wie Auftraggeber" is the first entry of the list. */
  const pickOrderingCustomer = async () => {
    fireEvent.click(screen.getByRole('combobox'))
    fireEvent.click(await screen.findByRole('option', { name: deWorkshop.orderParties.none }))
  }

  describe('bill-to field', () => {
    it('shows the payer and offers a change while the order is not invoiced', () => {
      render(<OrderBillToField order={order(withBillTo)} />)

      expect(screen.getByTestId('order-bill-to-value')).toHaveTextContent('Leasing Beispiel GmbH')
      expect(screen.getByRole('button', { name: deWorkshop.orderParties.change })).toBeInTheDocument()
    })

    it('warns when the payer is blocked for invoicing, with the reason', () => {
      const blocked = { ...LEASING, block_level: 'INVOICING', block_reason: 'Offener Saldo' }
      render(<OrderBillToField order={order({ ...withBillTo, bill_to_customer: blocked })} />)

      expect(screen.getByTestId('order-bill-to-blocked')).toHaveTextContent(
        `${deWorkshop.orderParties.billToBlocked}: Offener Saldo`,
      )
    })

    it.each([['NONE'], [undefined]])('shows no warning for a payer with block level %s', (blockLevel) => {
      render(<OrderBillToField order={order({ ...withBillTo, bill_to_customer: { ...LEASING, block_level: blockLevel } })} />)

      expect(screen.queryByTestId('order-bill-to-blocked')).not.toBeInTheDocument()
    })

    it('offers only a set button when no payer is set and renders no picker', () => {
      render(<OrderBillToField order={order()} />)

      expect(screen.getByRole('button', { name: deWorkshop.orderParties.set })).toBeInTheDocument()
      expect(screen.queryByRole('combobox')).not.toBeInTheDocument()
    })

    it('is read-only once the order is invoiced', () => {
      render(<OrderBillToField order={order({ ...withBillTo, status: 'INVOICED' })} />)

      expect(screen.getByTestId('order-bill-to-value')).toHaveTextContent('Leasing Beispiel GmbH')
      expect(screen.queryByRole('button')).not.toBeInTheDocument()
    })

    it('renders nothing for an invoiced order without a payer', () => {
      const { container } = render(<OrderBillToField order={order({ status: 'INVOICED' })} />)
      expect(container).toBeEmptyDOMElement()
    })

    it('saves the picked payer and never offers the ordering customer', async () => {
      render(<OrderBillToField order={order()} />)

      fireEvent.click(screen.getByRole('button', { name: deWorkshop.orderParties.set }))
      fireEvent.click(screen.getByRole('combobox'))
      expect(screen.queryByText('Max Muster')).not.toBeInTheDocument()
      fireEvent.click(await screen.findByText('Leasing Beispiel GmbH'))

      await waitFor(() => expect(mutateAsync).toHaveBeenCalledWith({ id: 'wo-1', billToCustomerId: 'cust-2' }))
      expect(toast.success).toHaveBeenCalledWith(deWorkshop.orderParties.saved)
    })

    it('clears the payer with null', async () => {
      render(<OrderBillToField order={order(withBillTo)} />)

      fireEvent.click(screen.getByRole('button', { name: deWorkshop.orderParties.change }))
      await pickOrderingCustomer()

      await waitFor(() => expect(mutateAsync).toHaveBeenCalledWith({ id: 'wo-1', billToCustomerId: null }))
      expect(mutateAsync).toHaveBeenCalledTimes(1)
    })

    it('reports a refused change with the German fallback', async () => {
      mutateAsync.mockRejectedValue(new Error('Failed to update workshop order'))
      render(<OrderBillToField order={order(withBillTo)} />)

      fireEvent.click(screen.getByRole('button', { name: deWorkshop.orderParties.change }))
      await pickOrderingCustomer()

      await waitFor(() => expect(toast.error).toHaveBeenCalledWith(deWorkshop.orderParties.saveFailed))
    })

    it('has no bill-to field for a stock-prep order without a customer', () => {
      const { container } = render(<OrderBillToField order={order({ customer_id: null })} />)
      expect(container).toBeEmptyDOMElement()
    })
  })

  describe('blocked payer (AUT-4624)', () => {
    const refusal = createHttpError('refused', 400, {
      code: 'CUSTOMER_PAYER_BLOCKED_ORDERS',
      params: { name: 'Leasing Beispiel GmbH', blockReason: 'Offene Rechnungen' },
    })
    const pickLeasing = async () => {
      fireEvent.click(screen.getByRole('button', { name: deWorkshop.orderParties.set }))
      fireEvent.click(screen.getByRole('combobox'))
      fireEvent.click(await screen.findByText('Leasing Beispiel GmbH'))
      await screen.findByTestId('payer-block')
    }

    it('names the blocked payer and lets the owner save with a reason', async () => {
      authState.role = 'OWNER'
      mutateAsync.mockRejectedValueOnce(refusal)
      render(<OrderBillToField order={order()} />)
      await pickLeasing()

      expect(screen.getByRole('alert')).toHaveTextContent('Leasing Beispiel GmbH')
      expect(toast.error).not.toHaveBeenCalled()
      expect(screen.queryByRole('button', { name: deWorkshop.orderParties.saveException })).not.toBeInTheDocument()

      fireEvent.click(screen.getByRole('checkbox'))
      fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Kulanz' } })
      fireEvent.click(screen.getByRole('button', { name: deWorkshop.orderParties.saveException }))

      await waitFor(() =>
        expect(mutateAsync).toHaveBeenLastCalledWith({
          id: 'wo-1',
          billToCustomerId: 'cust-2',
          overrideCustomerBlock: true,
          blockOverrideReason: 'Kulanz',
        }),
      )
    })

    it('only clears the payer after a refusal with the exception ticked', async () => {
      authState.role = 'OWNER'
      mutateAsync.mockRejectedValueOnce(refusal)
      const { rerender } = render(<OrderBillToField order={order()} />)
      await pickLeasing()
      fireEvent.click(screen.getByRole('checkbox'))
      fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Kulanz' } })
      rerender(<OrderBillToField order={order(withBillTo)} />)
      mutateAsync.mockClear()

      await pickOrderingCustomer()

      await waitFor(() => expect(toast.success).toHaveBeenCalled())
      expect(mutateAsync).toHaveBeenCalledTimes(1)
      expect(mutateAsync).toHaveBeenCalledWith({ id: 'wo-1', billToCustomerId: null })
    })

    it('takes back a refused pick with "Wie Auftraggeber" without saving', async () => {
      authState.role = 'OWNER'
      mutateAsync.mockRejectedValueOnce(refusal)
      render(<OrderBillToField order={order()} />)
      await pickLeasing()
      mutateAsync.mockClear()

      await pickOrderingCustomer()

      await waitFor(() => expect(screen.queryByTestId('payer-block')).not.toBeInTheDocument())
      expect(mutateAsync).not.toHaveBeenCalled()
    })

    it('offers no exception to a role that may not override', async () => {
      mutateAsync.mockRejectedValueOnce(refusal)
      render(<OrderBillToField order={order()} />)
      await pickLeasing()

      expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
      expect(screen.getByRole('combobox')).toBeInTheDocument()
    })
  })

  it('publishes the bill-to edit action to Cmd+K, except for TECH (AUT-638)', () => {
    function PaletteProbe() {
      const items = useCurrentRecordActions({ entity: 'workshop_order', id: 'wo-1' })
      return <output data-testid='palette-ids'>{items.map((item) => item.id).join(',')}</output>
    }
    const { unmount } = render(<><OrderBillToField order={order(withBillTo)} /><PaletteProbe /></>)
    expect(screen.getByTestId('palette-ids')).toHaveTextContent('workOrder.editBillTo')
    unmount()

    authState.role = 'TECH'
    render(<><OrderBillToField order={order(withBillTo)} /><PaletteProbe /></>)
    expect(screen.getByTestId('palette-ids')).toBeEmptyDOMElement()
  })
})
