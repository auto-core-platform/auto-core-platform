import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import { accessForRole } from '@/access/test-access'
import type { FixtureRole } from '@/access/role-permissions'
import * as vehiclesApi from '@/api/vehicles'
import * as workshopApi from '@/api/workshop'
import type { PayerProposal } from '@/features/workshop/order-payer'
import { useOrderPayerChoice } from '@/features/workshop/use-order-payer-choice'
import { formatIsoDateOnly } from '@/lib/format'
import { i18n } from '@/lib/i18n'
import { deWorkshop } from '@/test/de-workshop'
import enWorkshop from '../../../../../locales/en/workshop.json'
import { OrderPayerChoice } from './OrderPayerChoice'

vi.mock('@/api/workshop')
vi.mock('@/api/vehicles')
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
const auth = vi.hoisted(() => ({ role: 'ADMIN' as string }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(auth.role as FixtureRole) }))

const copy = deWorkshop.payer
const current = (name: string, source?: string) =>
  `${copy.current.replace('{{name}}', name)}${source ? ` (${source})` : ''}`

const LEASING = { customer_id: 'leasing', name: 'Leasing GmbH', missing_fields: [], role: 'LEASING' } as const
const WITH_LEASING: PayerProposal = {
  proposed_customer_id: 'leasing',
  source: 'VEHICLE',
  vehicle_payer: { ...LEASING, missing_fields: [] },
  customer_default: { customer_id: 'fleet', name: 'Fuhrpark AG', missing_fields: [] },
  expired: null,
}

const setPayer = vi.fn()
const report = vi.fn<(state: ReturnType<typeof useOrderPayerChoice>) => void>()
/** The hook state of the latest render. */
const choice = () => report.mock.lastCall![0]

function Harness() {
  const state = useOrderPayerChoice({ id: 'vehicle-1', customer: { id: 'driver' } })
  report(state)
  return <OrderPayerChoice state={state} />
}

function renderWith(proposal: PayerProposal | undefined, isError = false) {
  vi.mocked(workshopApi.usePayerProposal).mockReturnValue({ data: proposal, isError } as never)
  return render(<Harness />)
}

const radio = (name: string) => screen.getByRole('radio', { name })

describe('OrderPayerChoice (AUT-4623)', () => {
  beforeEach(async () => {
    vi.clearAllMocks()
    auth.role = 'ADMIN'
    i18n.addResourceBundle('en', 'workshop', enWorkshop, true, true)
    await i18n.changeLanguage('de')
    setPayer.mockResolvedValue({})
    vi.mocked(vehiclesApi.useSetVehiclePayer).mockReturnValue({ mutateAsync: setPayer } as never)
  })

  afterEach(cleanup)

  it('WHEN the car has a leasing payer THEN it is selected, named with its source and both payers are offered', () => {
    renderWith(WITH_LEASING)

    expect(screen.getByTestId('order-payer-current')).toHaveTextContent(current('Leasing GmbH', copy.sourceVehicle))
    expect(radio('Leasing GmbH')).toBeChecked()
    expect(radio('Fuhrpark AG')).not.toBeChecked()
    expect(radio(copy.customerPays)).not.toBeChecked()
    // Untouched, the server applies the same rule.
    expect(choice().payload).toEqual({})
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
  })

  it('WHEN the driver pays this order THEN one click sends it and the car is not changed', async () => {
    renderWith(WITH_LEASING)

    fireEvent.click(radio(copy.customerPays))

    expect(choice().payload).toEqual({ billToCustomerId: null })
    expect(screen.getByTestId('order-payer-current')).toHaveTextContent(current(copy.customerPays, copy.sourceThisOrder))
    expect(screen.getByRole('checkbox', { name: copy.forFuture })).not.toBeChecked()
    await choice().remember()
    expect(setPayer).not.toHaveBeenCalled()
  })

  it('WHEN "all future orders" is answered yes THEN the car gets the new payer', async () => {
    renderWith(WITH_LEASING)

    fireEvent.click(radio(copy.customerPays))
    fireEvent.click(screen.getByRole('checkbox', { name: copy.forFuture }))
    await choice().remember()

    expect(setPayer).toHaveBeenCalledWith({ vehicleId: 'vehicle-1', customerId: 'driver' })
  })

  it('WHEN saving on the car fails THEN the user is told and the order stands', async () => {
    setPayer.mockRejectedValue(new Error('nope'))
    renderWith(WITH_LEASING)

    fireEvent.click(radio('Fuhrpark AG'))
    fireEvent.click(screen.getByRole('checkbox', { name: copy.forFuture }))
    await expect(choice().remember()).resolves.toBeUndefined()

    expect(toast.error).toHaveBeenCalled()
  })

  it('WHEN the role may not change the car THEN the question for future orders is not asked', () => {
    auth.role = 'TECH'
    renderWith(WITH_LEASING)

    fireEvent.click(radio(copy.customerPays))

    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
  })

  it('WHEN the lease ended THEN it is not offered and the page names it', () => {
    renderWith({
      proposed_customer_id: null,
      source: 'CUSTOMER',
      vehicle_payer: null,
      customer_default: null,
      expired: { role: 'LEASING', valid_to: '2020-11-30', name: 'Leasing GmbH' },
    })

    expect(screen.getByTestId('order-payer-expired')).toHaveTextContent(
      copy.leasingExpired.replace('{{date}}', formatIsoDateOnly('2020-11-30')),
    )
    expect(screen.getByTestId('order-payer-current')).toHaveTextContent(current(copy.customerPays))
    expect(screen.queryByRole('radio')).not.toBeInTheDocument()
  })

  it('WHEN the selected company lacks address and UID THEN the order says so', () => {
    renderWith({ ...WITH_LEASING, vehicle_payer: { ...LEASING, missing_fields: ['address', 'vat_id'] } })

    expect(screen.getByTestId('payer-missing')).toHaveTextContent(
      copy.missing.replace('{{fields}}', `${copy.missingAddress}, ${copy.missingVatId}`),
    )
  })

  it('WHEN the paying company is the ordering customer THEN its missing data is still named', () => {
    renderWith({
      ...WITH_LEASING,
      proposed_customer_id: 'driver',
      vehicle_payer: { customer_id: 'driver', name: 'Fleet GmbH', missing_fields: ['vat_id'], role: 'BILL_TO' },
    })

    expect(screen.getByTestId('payer-missing')).toHaveTextContent(copy.missing.replace('{{fields}}', copy.missingVatId))
  })

  it('WHEN the car has no payer THEN nothing is added to the screen', () => {
    const { container } = renderWith({
      proposed_customer_id: 'fleet',
      source: 'CUSTOMER_DEFAULT',
      vehicle_payer: null,
      customer_default: WITH_LEASING.customer_default,
      expired: null,
    })

    expect(container).toBeEmptyDOMElement()
    expect(choice().payload).toEqual({})
  })

  it('WHEN the payer cannot be loaded THEN a short error shows', () => {
    renderWith(undefined, true)

    expect(screen.getByRole('alert')).toHaveTextContent(copy.loadFailed)
  })

  it('WHEN the language is English THEN the payer block is English', async () => {
    await i18n.changeLanguage('en')
    renderWith(WITH_LEASING)

    expect(screen.getByTestId('order-payer-current')).toHaveTextContent('Payer: Leasing GmbH (stored on the vehicle)')
  })
})
