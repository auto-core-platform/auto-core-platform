import { createHttpError } from '@/lib/error-utils'
import { describe, expect, it, vi } from 'vitest'

import { emptyCustomerForm, emptyVehicleForm } from '@/features/workshop/intake-form'
import { submitWorkshopIntakeOrder } from './workshop-order-intake-create'

const messages = {
  selectVehicle: 'select-vehicle',
  selectCustomer: 'select-customer',
  noCustomerLinked: 'no-customer',
  pickerlOpened: 'pickerl',
  orderCreated: 'created',
  createFailed: 'failed',
  phoneSaveFailed: 'phone-failed',
}

function deps(overrides: Partial<Parameters<typeof submitWorkshopIntakeOrder>[0]> = {}) {
  return {
    activeTab: 'existing' as const,
    selectedVehicle: null,
    selectedCustomer: null,
    customerMode: 'existing' as const,
    newVehicle: emptyVehicleForm(),
    newCustomer: emptyCustomerForm(),
    orderPayload: { odometer: 10, fuelLevel: 50 },
    pickerlMode: false,
    isCurrentAttempt: () => true,
    formSignature: 'sig',
    messages,
    registerVehicle: vi.fn(),
    updateCustomerPhone: vi.fn().mockResolvedValue({}),
    createOrder: vi.fn().mockResolvedValue({ id: 'order-1' }),
    pendingCallbacks: { listPendingMode: false, closeDialog: vi.fn() },
    notify: {
      toastSuccess: vi.fn(),
      onNavigateCreated: vi.fn(),
      toastError: vi.fn(),
      onVehicleExists: vi.fn(),
      onConflict: vi.fn(),
      onOtherSitePickerlOrder: vi.fn(),
      onCustomerMatch: vi.fn(),
      onPendingFailed: vi.fn(),
    },
    ...overrides,
  }
}

describe('submitWorkshopIntakeOrder', () => {
  it('asks for a vehicle when the existing tab has no customer link', async () => {
    const input = deps()
    await submitWorkshopIntakeOrder(input)
    expect(input.notify.toastError).toHaveBeenCalledWith('select-vehicle')
    expect(input.createOrder).not.toHaveBeenCalled()
  })

  it('creates a pickerl order from the selected vehicle', async () => {
    const input = deps({
      pickerlMode: true,
      selectedVehicle: {
        id: 'vehicle-1',
        year: 2018,
        make: 'VW',
        model: 'Golf',
        customer: { id: 'customer-1', first_name: 'Pilot', last_name: 'Customer' },
      } as never,
    })
    await submitWorkshopIntakeOrder(input)
    expect(input.createOrder).toHaveBeenCalledWith(expect.objectContaining({
      customerId: 'customer-1',
      vehicleId: 'vehicle-1',
      createPickerlTask: true,
    }))
    expect(input.notify.onNavigateCreated).toHaveBeenCalledWith('order-1', 'pickerl', undefined)
  })

  it('marks the pending row when create rejects in list-pending mode', async () => {
    const onPendingFailed = vi.fn()
    const onPendingOrder = vi.fn()
    const createOrder = vi.fn().mockRejectedValue(new Error('down'))
    const input = deps({
      selectedVehicle: {
        id: 'vehicle-1',
        year: 2018,
        make: 'VW',
        model: 'Golf',
        customer: { id: 'customer-1', first_name: 'Pilot', last_name: 'Customer' },
      } as never,
      createOrder,
      pendingCallbacks: {
        listPendingMode: true,
        closeDialog: vi.fn(),
        onPendingOrder,
      },
      notify: {
        toastSuccess: vi.fn(),
        onNavigateCreated: vi.fn(),
        toastError: vi.fn(),
        onVehicleExists: vi.fn(),
        onConflict: vi.fn(),
        onOtherSitePickerlOrder: vi.fn(),
        onCustomerMatch: vi.fn(),
        onPendingFailed,
      },
    })

    await expect(submitWorkshopIntakeOrder(input)).resolves.toBeUndefined()
    expect(onPendingOrder).toHaveBeenCalledTimes(1)
    // Retry re-sends this payload, so the row must carry exactly what the create was called with.
    expect(onPendingOrder.mock.calls[0][0].createPayload).toEqual(createOrder.mock.calls[0][0])
    const localId = onPendingOrder.mock.calls[0][1].localId as string
    expect(onPendingFailed).toHaveBeenCalledWith(localId, { message: 'failed' })
    expect(input.pendingCallbacks.closeDialog).toHaveBeenCalledTimes(1)
    expect(input.notify.toastError).not.toHaveBeenCalled()
  })

  // Regression: the extraction dropped the old try/catch, so a failing vehicle registration became an unhandled rejection with no feedback.
  it.each([
    ['new-vehicle', false],
    ['new-vehicle', true],
    ['registration-document', false],
    ['registration-document', true],
  ] as const)('toasts the error and creates nothing when registering a vehicle fails on %s (list pending: %s)', async (activeTab, listPendingMode) => {
    const onPendingOrder = vi.fn()
    const createOrder = vi.fn()
    const input = deps({
      activeTab,
      customerMode: 'new',
      registerVehicle: vi.fn().mockRejectedValue(new Error('register down')),
      createOrder,
      pendingCallbacks: { listPendingMode, closeDialog: vi.fn(), onPendingOrder },
    })

    await expect(submitWorkshopIntakeOrder(input)).resolves.toBeUndefined()
    expect(input.notify.toastError).toHaveBeenCalledTimes(1)
    expect(input.notify.toastError).toHaveBeenCalledWith('failed')
    expect(createOrder).not.toHaveBeenCalled()
    expect(onPendingOrder).not.toHaveBeenCalled()
    expect(input.pendingCallbacks.closeDialog).not.toHaveBeenCalled()
  })

  it('offers the existing vehicle when the VIN is already registered and creates nothing', async () => {
    const createOrder = vi.fn()
    const input = deps({
      activeTab: 'new-vehicle',
      customerMode: 'new',
      registerVehicle: vi.fn().mockRejectedValue(
        createHttpError('x', 409, { code: 'VEHICLE_ALREADY_EXISTS', vehicleId: 'v-golf', plate: 'W-1', make: 'VW', model: 'Golf' }),
      ),
      createOrder,
    })

    await submitWorkshopIntakeOrder(input)

    expect(input.notify.onVehicleExists).toHaveBeenCalledWith('v-golf')
    expect(createOrder).not.toHaveBeenCalled()
  })

  it('does not offer a vehicle for other registration failures', async () => {
    const input = deps({
      activeTab: 'new-vehicle',
      customerMode: 'new',
      registerVehicle: vi.fn().mockRejectedValue(new Error('register down')),
    })

    await submitWorkshopIntakeOrder(input)

    expect(input.notify.onVehicleExists).not.toHaveBeenCalled()
  })

  // Regression guard for Retry: a create that succeeded must never be reported as failed because the success handler threw.
  it('does not mark a created order as failed when the success handler throws', async () => {
    const onPendingFailed = vi.fn()
    const input = deps({
      selectedVehicle: {
        id: 'vehicle-1', year: 2018, make: 'VW', model: 'Golf',
        customer: { id: 'customer-1', first_name: 'Pilot', last_name: 'Customer' },
      } as never,
      pendingCallbacks: {
        listPendingMode: true,
        closeDialog: vi.fn(),
        onPendingOrder: vi.fn(),
        onPendingOrderSettled: () => { throw new Error('settle handler broke') },
      },
      notify: { toastSuccess: vi.fn(), onNavigateCreated: vi.fn(), toastError: vi.fn(), onVehicleExists: vi.fn(), onConflict: vi.fn(), onOtherSitePickerlOrder: vi.fn(), onCustomerMatch: vi.fn(), onPendingFailed },
    })

    await submitWorkshopIntakeOrder(input).catch(() => undefined)
    expect(onPendingFailed).not.toHaveBeenCalled()
  })

  describe('email match on a new customer (AUT-1943)', () => {
    const matchError = {
      status: 409,
      data: {
        code: 'WORKSHOP_INTAKE_CUSTOMER_EMAIL_MATCH',
        candidateCustomerId: 'c-max',
        candidateName: 'Max Mustermann',
      },
    }
    const newCustomerDeps = (overrides: Parameters<typeof deps>[0] = {}) =>
      deps({
        activeTab: 'new-vehicle',
        customerMode: 'new',
        newVehicle: { ...emptyVehicleForm(), vin: 'V1', plate: 'P1', make: 'Fiat', model: 'Punto', year: '2015' },
        newCustomer: { ...emptyCustomerForm(), firstName: 'Susanne', lastName: 'Andere', email: 'max@example.at' },
        ...overrides,
      })

    it('hands the candidate to the prompt instead of a dead-end toast, creating no order', async () => {
      const input = newCustomerDeps({ registerVehicle: vi.fn().mockRejectedValue(matchError) })
      await submitWorkshopIntakeOrder(input)
      expect(input.notify.onCustomerMatch).toHaveBeenCalledWith({ id: 'c-max', name: 'Max Mustermann', phone: undefined, emailMatch: false })
      expect(input.notify.toastError).not.toHaveBeenCalled()
      expect(input.createOrder).not.toHaveBeenCalled()
    })

    it('sends the advisor choice with the register payload on retry', async () => {
      const registerVehicle = vi.fn().mockResolvedValue({ id: 'v-1', customer: { id: 'c-max' } })
      await submitWorkshopIntakeOrder(newCustomerDeps({ registerVehicle, customerChoice: { createNewCustomer: true } }))
      expect(registerVehicle).toHaveBeenCalledWith(expect.objectContaining({ createNewCustomer: true, firstName: 'Susanne' }))
      await submitWorkshopIntakeOrder(newCustomerDeps({ registerVehicle, customerChoice: { customerId: 'c-max' } }))
      expect(registerVehicle).toHaveBeenLastCalledWith(expect.objectContaining({ customerId: 'c-max' }))
    })

    it('sends another email with createNewCustomer', async () => {
      const registerVehicle = vi.fn().mockResolvedValue({ id: 'v-1', customer: { id: 'c-new' } })
      await submitWorkshopIntakeOrder(newCustomerDeps({ registerVehicle, customerChoice: { createNewCustomer: true, email: 'susanne@example.at' } }))
      expect(registerVehicle).toHaveBeenCalledWith(expect.objectContaining({ createNewCustomer: true, email: 'susanne@example.at' }))
    })

    it('saves the confirmed phone on the existing customer, never sends it to register', async () => {
      const registerVehicle = vi.fn().mockResolvedValue({ id: 'v-1', customer: { id: 'c-max' } })
      const input = newCustomerDeps({ registerVehicle, customerChoice: { customerId: 'c-max', updatePhone: '0699 1111111' } })
      await submitWorkshopIntakeOrder(input)
      expect(registerVehicle.mock.calls[0][0]).not.toHaveProperty('updatePhone')
      expect(input.updateCustomerPhone).toHaveBeenCalledWith('c-max', '0699 1111111')
      expect(input.createOrder).toHaveBeenCalledWith(expect.objectContaining({ vehicleId: 'v-1', customerId: 'c-max' }))
    })

    it('reports a failed phone save but still creates the order', async () => {
      const registerVehicle = vi.fn().mockResolvedValue({ id: 'v-1', customer: { id: 'c-max' } })
      const input = newCustomerDeps({
        registerVehicle,
        updateCustomerPhone: vi.fn().mockRejectedValue(new Error('nope')),
        customerChoice: { customerId: 'c-max', updatePhone: '0699 1111111' },
      })
      await submitWorkshopIntakeOrder(input)
      expect(input.notify.toastError).toHaveBeenCalledWith('phone-failed')
      expect(input.createOrder).toHaveBeenCalledWith(expect.objectContaining({ vehicleId: 'v-1', customerId: 'c-max' }))
    })

    it('does not touch the phone when the advisor keeps the existing one', async () => {
      const registerVehicle = vi.fn().mockResolvedValue({ id: 'v-1', customer: { id: 'c-max' } })
      const input = newCustomerDeps({ registerVehicle, customerChoice: { customerId: 'c-max' } })
      await submitWorkshopIntakeOrder(input)
      expect(input.updateCustomerPhone).not.toHaveBeenCalled()
    })
  })
  describe('§57a order open at another site', () => {
    const vehicle = {
      id: 'vehicle-1',
      year: 2018,
      make: 'VW',
      model: 'Golf',
      customer: { id: 'customer-1', first_name: 'Pilot', last_name: 'Customer' },
    } as never

    it('reports the other-site order instead of toasting when the server asks for confirmation', async () => {
      const createOrder = vi.fn().mockRejectedValue(
        createHttpError('x', 409, {
          code: 'PICKERL_ORDER_AT_OTHER_SITE',
          orderId: 'wo-11',
          orderNumber: 'WO-2026-0011',
          siteName: 'Wien',
        }),
      )
      const input = deps({ pickerlMode: true, selectedVehicle: vehicle, createOrder })

      await submitWorkshopIntakeOrder(input)

      expect(input.notify.onOtherSitePickerlOrder).toHaveBeenCalledWith({
        orderNumber: 'WO-2026-0011',
        siteName: 'Wien',
        vehicleId: 'vehicle-1',
      })
      expect(input.notify.toastError).not.toHaveBeenCalled()
    })

    it('resends the create with confirmPickerlOtherSite after the advisor confirmed', async () => {
      const input = deps({ pickerlMode: true, selectedVehicle: vehicle, confirmPickerlOtherSite: true })

      await submitWorkshopIntakeOrder(input)

      expect(input.createOrder).toHaveBeenCalledWith(
        expect.objectContaining({ createPickerlTask: true, confirmPickerlOtherSite: true }),
      )
    })

    it('does not send the confirmation flag on the first attempt', async () => {
      const createOrder = vi.fn().mockResolvedValue({ id: 'order-1' })
      const input = deps({ pickerlMode: true, selectedVehicle: vehicle, createOrder })

      await submitWorkshopIntakeOrder(input)

      expect(createOrder.mock.calls[0][0]).not.toHaveProperty('confirmPickerlOtherSite')
    })
  })
})
