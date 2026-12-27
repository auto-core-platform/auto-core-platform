import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import * as vehicleStockApi from '@/api/vehicle-stock'
import type { VehicleSale } from '@/api/vehicle-stock'
import { accessForRole } from '@/access/test-access'
import { throwHttpError } from '@/lib/error-utils'
import { createVehicleSaleActions } from '@/features/actions/vehicle-stock-actions'
import { changeUiLanguage, ensureNamespaceLoaded, i18n } from '@/lib/i18n'
import { formattedCurrencyPattern } from '@/test/format-assertions'
import { deVehicleStock } from '@/test/de-vehicleStock'
import enVehicleStock from '../../../../../locales/en/vehicleStock.json'
import { VehicleSaleCancellation } from './VehicleSaleCancellation'
import type { VehicleSaleDraft } from './useVehicleSaleAutosave'

vi.mock('@/api/vehicle-stock')
const downPayments = vi.hoisted(() => ({ value: [] as { status: string; received: string }[], refetch: vi.fn() }))
vi.mock('@/api/down-payments', () => ({
  useDownPayments: () => ({ data: downPayments.value, refetch: downPayments.refetch }),
}))
const role = vi.hoisted(() => ({ value: 'ADMIN' as 'ADMIN' | 'SALES' }))
vi.mock('@/access/use-access', async () => {
  const { accessForRole } = await import('@/access/test-access')
  return { useAccess: () => accessForRole(role.value) }
})
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const de = deVehicleStock.sale.cancel
const cancelSale = vi.fn()
const settlePendingSave = vi.fn()
const flushTradeIn = vi.fn()
const onOpenChange = vi.fn()
const onReload = vi.fn()

const draftSale = {
  id: 'sale-1',
  sale_number: 'VS-2026-0001',
  status: 'DRAFT',
  reservation_deposit: '1000.00',
} as unknown as VehicleSale
const plainSale = { ...draftSale, reservation_deposit: null }

const choosePaidBack = () => {
  fireEvent.click(screen.getByRole('radio', { name: deVehicleStock.reservation.resolutions.PAID_BACK }))
  fireEvent.click(screen.getByRole('radio', { name: deVehicleStock.reservation.payBackMethods.CASH }))
}

const reloadSale = vi.fn()

function renderCancellation(sale: VehicleSale | undefined, open = true) {
  return render(
    <VehicleSaleCancellation
      sale={sale}
      open={open}
      onOpenChange={onOpenChange}
      draft={{ settlePendingSave } as unknown as VehicleSaleDraft}
      tradeInRef={{ current: { flush: flushTradeIn, unsaved: vi.fn() } }}
      reloadSale={reloadSale}
      onReload={onReload}
    />,
  )
}

const typeReason = (value: string) =>
  fireEvent.change(screen.getByLabelText(de.reasonLabel), { target: { value } })

async function submit() {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: de.submit }))
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  downPayments.value = []
  role.value = 'ADMIN'
  reloadSale.mockResolvedValue(true)
  cancelSale.mockResolvedValue({})
  settlePendingSave.mockResolvedValue(undefined)
  flushTradeIn.mockResolvedValue(undefined)
  vi.mocked(vehicleStockApi.useCancelVehicleSale).mockReturnValue({
    mutateAsync: cancelSale,
  } as unknown as ReturnType<typeof vehicleStockApi.useCancelVehicleSale>)
})

afterEach(async () => {
  cleanup()
  await changeUiLanguage('de')
})

const downPaymentReason = () => screen.getByRole('button', { name: de.submit })

describe('VehicleSaleCancellation', () => {
  it.each([
    ['Gutschreiben und zurückzahlen', 'PAY_BACK'],
    ['Als Guthaben behalten', 'KEEP_AS_CREDIT'],
  ])('asks for a paid down payment and sends "%s" (AUT-4689)', async (label, sent) => {
    downPayments.value = [{ status: 'PAID', received: '5000.00' }]
    renderCancellation(plainSale)
    typeReason('Kunde springt ab')

    expect(screen.getByTestId('cancel-down-payment')).toHaveTextContent(formattedCurrencyPattern(5000))
    expect(downPaymentReason()).toBeDisabled()
    expect(downPaymentReason()).toHaveAccessibleDescription('Wählen: zurückzahlen oder Guthaben')
    fireEvent.click(screen.getByRole('radio', { name: label }))
    await submit()

    expect(cancelSale).toHaveBeenCalledWith({
      id: 'sale-1',
      reason: 'Kunde springt ab',
      down_payment_resolution: sent,
    })
  })

  it('asks once when a down payment invoice took the deposit over (AUT-4689)', async () => {
    downPayments.value = [{ status: 'PAID', received: '1000.00' }]
    renderCancellation({ ...draftSale, reservation_deposit_held: false })
    typeReason('Kunde springt ab')

    expect(screen.queryByTestId('vehicle-sale-cancel-deposit')).not.toBeInTheDocument()
    expect(screen.getAllByRole('group')).toHaveLength(1)
    fireEvent.click(screen.getByRole('radio', { name: 'Gutschreiben und zurückzahlen' }))
    await submit()

    expect(cancelSale).toHaveBeenCalledWith({
      id: 'sale-1',
      reason: 'Kunde springt ab',
      down_payment_resolution: 'PAY_BACK',
    })
  })

  it('asks nothing for an unpaid down payment (AUT-4689)', async () => {
    downPayments.value = [{ status: 'OPEN', received: '0.00' }]
    renderCancellation(plainSale)
    typeReason('Kunde springt ab')

    expect(screen.queryByTestId('cancel-down-payment')).not.toBeInTheDocument()
    await submit()

    expect(cancelSale).toHaveBeenCalledWith({ id: 'sale-1', reason: 'Kunde springt ab' })
  })

  it('says why sales staff cannot cancel an order with a down payment (AUT-4689)', () => {
    role.value = 'SALES'
    downPayments.value = [{ status: 'OPEN', received: '0.00' }]
    renderCancellation(plainSale)
    typeReason('Kunde springt ab')

    expect(downPaymentReason()).toBeDisabled()
    expect(downPaymentReason()).toHaveAccessibleDescription('Stornieren nur durch Inhaber oder Admin')
  })

  it('reloads the down payments when money arrived meanwhile (AUT-4689)', async () => {
    const refusal = JSON.stringify({ code: 'DOWN_PAYMENT_RESOLUTION_REQUIRED', message: 'decide' })
    cancelSale.mockImplementation(() => throwHttpError(new Response(refusal, { status: 422 }), 'failed'))
    renderCancellation(plainSale)
    typeReason('Kunde springt ab')
    await submit()

    expect(downPayments.refetch).toHaveBeenCalledTimes(1)
  })

  it('names the deposit and blocks the button until the money and the reason are decided', () => {
    renderCancellation(draftSale)

    expect(screen.getByTestId('vehicle-sale-cancel-deposit')).toHaveTextContent(formattedCurrencyPattern(1000))
    const button = screen.getByRole('button', { name: de.submit })
    expect(button).toBeDisabled()
    expect(button).toHaveAccessibleDescription(deVehicleStock.reservation.blocked.resolution)
    fireEvent.click(screen.getByRole('radio', { name: deVehicleStock.reservation.resolutions.PAID_BACK }))
    expect(button).toHaveAccessibleDescription(deVehicleStock.reservation.blocked.payBackMethod)
    choosePaidBack()
    expect(button).toHaveAccessibleDescription(de.reasonRequired)
    typeReason('   ')
    expect(button).toBeDisabled()
  })

  it('shows no deposit block without a deposit', () => {
    renderCancellation(plainSale)

    expect(screen.queryByTestId('vehicle-sale-cancel-deposit')).not.toBeInTheDocument()
  })

  it('waits for running saves, sends the trimmed reason and reloads the page', async () => {
    renderCancellation(draftSale)
    choosePaidBack()
    typeReason('  Kunde hat es sich anders überlegt ')

    await submit()

    expect(settlePendingSave).toHaveBeenCalledBefore(cancelSale)
    expect(flushTradeIn).toHaveBeenCalledBefore(cancelSale)
    expect(cancelSale).toHaveBeenCalledWith({
      id: 'sale-1',
      reason: 'Kunde hat es sich anders überlegt',
      reservation_deposit_resolution: 'PAID_BACK',
      reservation_deposit_payback_method: 'CASH',
    })
    expect(toast.success).toHaveBeenCalledWith(de.done)
    expect(onOpenChange).toHaveBeenCalledWith(false)
    expect(onReload).toHaveBeenCalledTimes(1)
  })

  it('cancels although a waiting save was refused', async () => {
    settlePendingSave.mockRejectedValue(new Error('refused'))
    flushTradeIn.mockRejectedValue(new Error('incomplete'))
    renderCancellation(plainSale)
    typeReason('Storno')

    await submit()

    expect(cancelSale).toHaveBeenCalledTimes(1)
  })

  it('keeps the dialog open with the reason when the server refuses', async () => {
    cancelSale.mockRejectedValue(new Error('boom'))
    renderCancellation(plainSale)
    typeReason('Storno')

    await submit()

    expect(toast.error).toHaveBeenCalledWith(de.failed)
    expect(onOpenChange).not.toHaveBeenCalled()
    expect(screen.getByLabelText(de.reasonLabel)).toHaveValue('Storno')
  })

  it('closes and reloads when the sale is no longer a draft', async () => {
    const refusal = JSON.stringify({ code: 'VEHICLE_SALE_NOT_DRAFT', message: 'no draft' })
    cancelSale.mockImplementation(() => throwHttpError(new Response(refusal, { status: 409 }), 'failed'))
    renderCancellation(plainSale)
    typeReason('Storno')

    await submit()

    expect(reloadSale).toHaveBeenCalledBefore(onReload)
    expect(onReload).toHaveBeenCalledTimes(1)
  })

  it('asks for the decision when a deposit was recorded meanwhile', async () => {
    const refusal = JSON.stringify({ code: 'RESERVATION_DEPOSIT_RESOLUTION_REQUIRED', message: 'decide' })
    cancelSale.mockImplementation(() => throwHttpError(new Response(refusal, { status: 422 }), 'failed'))
    renderCancellation(plainSale)
    typeReason('Storno')

    await submit()

    expect(reloadSale).toHaveBeenCalledTimes(1)
    expect(onOpenChange).not.toHaveBeenCalled()
  })

  it('names when and why a sale was cancelled', () => {
    renderCancellation(
      { ...draftSale, status: 'CANCELLED', cancel_reason: 'Kein Interesse', cancelled_at: '2026-01-05T09:00:00.000Z' },
      false,
    )

    const notice = screen.getByTestId('vehicle-sale-cancelled')
    expect(notice).toHaveTextContent('Kein Interesse')
    expect(notice).toHaveTextContent('05.01.2026')
  })

  it('names the sale that closed a draft (AUT-3581)', () => {
    renderCancellation(
      { ...draftSale, status: 'CANCELLED', cancel_reason: 'VEHICLE_SOLD:VS-2026-0002', cancelled_at: '2026-01-05T09:00:00.000Z' },
      false,
    )

    const notice = screen.getByTestId('vehicle-sale-cancelled')
    expect(notice).toHaveTextContent('Fahrzeug verkauft mit VS-2026-0002')
    expect(notice).not.toHaveTextContent('VEHICLE_SOLD')
  })

  it('reads in English', async () => {
    await changeUiLanguage('en')
    await ensureNamespaceLoaded('vehicleStock')
    renderCancellation(draftSale)

    expect(screen.getByRole('button', { name: enVehicleStock.sale.cancel.submit })).toBeInTheDocument()
  })

  it.each([
    ['OWNER', true],
    ['ADMIN', true],
    ['SALES', true],
    ['ACCOUNTING', false],
    ['TECH', false],
  ] as const)('offers the action to %s: %s', (role, allowed) => {
    const { cancel } = createVehicleSaleActions(i18n.getFixedT('de', 'vehicleStock'))

    expect(cancel.isAllowed(accessForRole(role))).toBe(allowed)
  })

  it('asks what happens to the open internal order before cancelling (AUT-4551)', async () => {
    const lines = [{ internal_order: { id: 'wo-1', order_number: 'WO-1', open: true } }]
    renderCancellation({ ...plainSale, lines } as unknown as VehicleSale)
    typeReason('Kunde abgesprungen')
    const button = screen.getByRole('button', { name: de.submit })
    expect(button).toBeDisabled()
    expect(button).toHaveAccessibleDescription(deVehicleStock.sale.lines.internalOrder.choose)

    fireEvent.click(screen.getByRole('radio', { name: deVehicleStock.sale.lines.internalOrder.keep }))
    await submit()

    expect(cancelSale).toHaveBeenCalledWith({ id: 'sale-1', reason: 'Kunde abgesprungen', internal_order_resolution: 'keep' })
  })
})
