import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import * as vehicleStockApi from '@/api/vehicle-stock'
import type { VehicleSale } from '@/api/vehicle-stock'
import { useCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import { viennaToday } from '@/lib/remaining-days'
import { throwHttpError } from '@/lib/error-utils'
import { changeUiLanguage, ensureNamespaceLoaded, i18n } from '@/lib/i18n'
import { deVehicleStock } from '@/test/de-vehicleStock'
import deCommon from '../../../../../locales/de/common.json'
import enVehicleStock from '../../../../../locales/en/vehicleStock.json'
import { VehicleSaleWarrantyCorrection } from './VehicleSaleWarrantyCorrection'

const state = vi.hoisted(() => ({ role: 'ADMIN' as 'ADMIN' | 'ACCOUNTING' | 'SALES' | 'TECH' }))
vi.mock('@/access/use-access', async () => {
  const { accessForRole } = await import('@/access/test-access')
  return { useAccess: () => accessForRole(state.role) }
})
vi.mock('@/api/vehicle-stock')
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const de = deVehicleStock.sale.correction
const mutateAsync = vi.fn()
const onCorrected = vi.fn()

const invoiced = {
  id: 'sale-1',
  status: 'INVOICED',
  sale_price: 12000,
  contract_concluded_at: '2026-10-01T00:00:00.000Z',
  handed_over_at: null,
  buyer_is_consumer: true,
  gewaehrleistung_shortened_negotiated: false,
} as unknown as VehicleSale

function PaletteProbe() {
  const items = useCurrentRecordActions({ entity: 'vehicle_sale', id: 'sale-1' })
  return <ul>{items.map((item) => <li key={item.id} data-testid="palette-item">{item.id}</li>)}</ul>
}

function renderCorrection(sale: VehicleSale | undefined = invoiced) {
  return render(
    <MemoryRouter>
      <VehicleSaleWarrantyCorrection sale={sale} onCorrected={onCorrected} />
      <PaletteProbe />
    </MemoryRouter>,
  )
}

const click = async (name: string) => {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name }))
  })
}
const type = (name: string, value: string) =>
  fireEvent.change(screen.getByRole('textbox', { name }), { target: { value } })
const save = () => screen.getByRole('button', { name: de.save })

beforeEach(async () => {
  vi.clearAllMocks()
  state.role = 'ADMIN'
  mutateAsync.mockResolvedValue({})
  vi.mocked(vehicleStockApi.useCorrectVehicleSaleWarranty).mockReturnValue({
    mutateAsync,
    isPending: false,
  } as unknown as ReturnType<typeof vehicleStockApi.useCorrectVehicleSaleWarranty>)
  await ensureNamespaceLoaded('vehicleStock')
})

afterEach(async () => {
  cleanup()
  await changeUiLanguage('de')
})

describe('VehicleSaleWarrantyCorrection', () => {
  it('records the handover of today with two clicks and keeps the stored facts', async () => {
    renderCorrection()

    await click(de.recordHandover)
    await click(de.save)

    expect(mutateAsync).toHaveBeenCalledWith({
      id: 'sale-1',
      data: {
        reason: de.handoverReason,
        contract_concluded_at: '2026-10-01',
        handed_over_at: viennaToday(),
        buyer_is_consumer: true,
        gewaehrleistung_shortened_negotiated: false,
      },
    })
    expect(toast.success).toHaveBeenCalledWith(de.saved)
    expect(onCorrected).toHaveBeenCalledTimes(1)
  })

  it('asks for the contract date when a sale was invoiced without one', async () => {
    renderCorrection({ ...invoiced, contract_concluded_at: null })

    await click(de.recordHandover)

    expect(save()).toBeDisabled()
    expect(save()).toHaveAccessibleDescription(de.contractRequired)
    type(deVehicleStock.sale.contractDate, '01.10.2026')
    await click(de.save)
    expect(mutateAsync.mock.calls[0][0].data.contract_concluded_at).toBe('2026-10-01')
  })

  it('requires a reason for a correction and sends the changed facts', async () => {
    renderCorrection({ ...invoiced, handed_over_at: '2026-10-08T00:00:00.000Z' })

    expect(screen.queryByRole('button', { name: de.recordHandover })).toBeNull()
    await click(de.correct)
    expect(save()).toBeDisabled()
    expect(save()).toHaveAccessibleDescription(de.reasonRequired)

    fireEvent.click(screen.getByRole('checkbox', { name: deVehicleStock.sale.warranty.consumerBuyer }))
    type(de.reason, '  Unternehmer  ')
    await click(de.save)

    expect(mutateAsync).toHaveBeenCalledWith({
      id: 'sale-1',
      data: {
        reason: 'Unternehmer',
        contract_concluded_at: '2026-10-01',
        handed_over_at: '2026-10-08',
        buyer_is_consumer: false,
        gewaehrleistung_shortened_negotiated: false,
      },
    })
  })

  it('keeps the dialog open and shows why the server refused', async () => {
    const refusal = JSON.stringify({ code: 'GEWAEHRLEISTUNG_RULE_NOT_AVAILABLE', message: 'Für Verträge vor dem 01.01.2022 ist keine Regel hinterlegt.' })
    mutateAsync.mockImplementation(() => throwHttpError(new Response(refusal, { status: 422 }), 'failed'))
    renderCorrection()

    await click(de.recordHandover)
    await click(de.save)

    expect(screen.getByRole('alert')).toHaveTextContent('01.01.2022')
    expect(onCorrected).not.toHaveBeenCalled()
  })

  it('offers both actions in Cmd+K and links the change history', () => {
    renderCorrection()

    const ids = screen.getAllByTestId('palette-item').map((item) => item.textContent)
    expect(ids).toEqual(expect.arrayContaining(['vehicleSale.recordHandover', 'vehicleSale.correctWarranty', 'vehicleSale.auditHistory']))
    expect(screen.getByRole('link', { name: deCommon.actions.auditHistory })).toHaveAttribute(
      'href',
      '/settings/audit-logs?filter_entityType=VehicleSale&filter_entityId=sale-1',
    )
  })

  it.each(['ACCOUNTING', 'TECH'] as const)('offers no correction to %s', (role) => {
    state.role = role
    renderCorrection()

    expect(screen.queryByRole('button', { name: de.recordHandover })).toBeNull()
    expect(screen.queryByRole('button', { name: de.correct })).toBeNull()
  })

  it.each(['DRAFT', 'CANCELLED'] as const)('shows nothing on a %s sale', (status) => {
    renderCorrection({ ...invoiced, status })

    expect(screen.queryByRole('button')).toBeNull()
  })

  it('labels the buttons in English', async () => {
    await changeUiLanguage('en')
    renderCorrection()

    expect(screen.getByRole('button', { name: enVehicleStock.sale.correction.recordHandover })).toBeInTheDocument()
    expect(i18n.t('vehicleStock:sale.contractDateMissing')).toBe(enVehicleStock.sale.contractDateMissing)
  })
})
