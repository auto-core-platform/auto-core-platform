import { MemoryRouter } from 'react-router-dom'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import deInventory from '../../../../../locales/de/inventory.json'
import { registerGermanUiForTests } from '@/test/german-ui'
import { TyreSetActionDialog } from './TyreSetActionDialog'
import type { TyreOutboundWarning } from './tyre-outbound-warning'
import { fillTreads } from '@/features/tyre-report/tyre-report.test-helpers'

const { mutateAsync, occupancyParams, occupancy, defaultLocations, useLocations, useWorkshopOrders, useBays } = vi.hoisted(() => ({
  mutateAsync: vi.fn(),
  occupancyParams: vi.fn(),
  occupancy: { current: { occupants: [] as Array<{ id: string; number: string; customerName: string }>, suggestedBinLabel: 'R-02' } },
  defaultLocations: [
    { id: 'rack-1', code: 'Rack 1', type: 'customer_storage' },
    { id: 'rack-2', code: 'Rack 2', type: 'customer_storage' },
    { id: 'rack-3', name: 'Halle A', code: 'R3', type: 'customer_storage' },
    { id: 'warehouse-1', code: 'Warehouse', type: 'warehouse' },
  ],
  useLocations: vi.fn(),
  useWorkshopOrders: vi.fn(() => ({
    data: {
      data: [
        {
          id: 'order-1',
          odometer: 98000,
          order_number: 'WO-2026-0074',
          status: 'SCHEDULED',
          bayId: 'bay-1',
          scheduledStartAt: '2026-06-14T08:00:00.000Z',
          createdAt: '2026-06-01T08:00:00.000Z',
        },
        {
          id: 'order-2',
          odometer: 112400,
          order_number: 'WO-2026-0075',
          status: 'INTAKE',
          bayId: 'bay-2',
          scheduledStartAt: '2026-06-15T10:00:00.000Z',
          createdAt: '2026-06-02T08:00:00.000Z',
        },
      ],
    },
    isLoading: false,
  })),
  useBays: vi.fn(() => ({
    data: {
      data: [
        { id: 'bay-1', name: 'Bühne 1' },
        { id: 'bay-2', name: 'Bühne 2' },
      ],
    },
  })),
}))
vi.mock('@/api/locations', () => ({ useLocations }))
vi.mock('@/api/workshop', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/workshop')>()
  return { ...actual, useWorkshopOrders }
})
vi.mock('@/api/bays', () => ({ useBays }))
vi.mock('@/api/tyre-storage', () => ({
  useTyreSetAction: () => ({ mutateAsync, isPending: false }),
  useTyreBinOccupancy: (params: unknown) => {
    occupancyParams(params)
    return { data: occupancy.current }
  },
}))
registerGermanUiForTests()
afterEach(() => {
  vi.useRealTimers()
  cleanup()
})
beforeEach(() => {
  mutateAsync.mockReset().mockResolvedValue({})
  occupancy.current = { occupants: [], suggestedBinLabel: 'R-02' }
  useLocations.mockReset().mockImplementation(() => ({ data: defaultLocations }))
  useWorkshopOrders.mockClear()
  useBays.mockClear()
})

function renderDialog(action: 'check-in' | 'check-out' | 'move' | 'inspect', vehicleId: string | null = 'vehicle-1', outboundWarning?: TyreOutboundWarning) {
  const onOpenChange = vi.fn()
  render(<TyreSetActionDialog open onOpenChange={onOpenChange} tyreSetId="set-1" action={action} vehicleId={vehicleId} season="SUMMER" outboundWarning={outboundWarning} />)
  return onOpenChange
}

describe('TyreSetActionDialog', () => {
  describe('safety warning on Auslagern (AUT-2313)', () => {
    const warning: TyreOutboundWarning = { minTreadMm: 3.6, ageMonths: 115, belowWinter: true, winterLimitMm: 4, urgentOther: false, belowLegal: false, tooOld: true }

    it('shows tread and age and still confirms with the decision noted on the event', async () => {
      const close = renderDialog('check-out', 'vehicle-1', warning)
      const notice = await screen.findByTestId('tyre-outbound-warning')
      expect(notice).toHaveTextContent('Profil unter 4 mm: kein Winterreifen in Österreich')
      expect(notice).toHaveTextContent('Niedrigste Profiltiefe 3,6 mm')
      expect(notice).toHaveTextContent('Reifenalter 115 Monate')
      fireEvent.change(screen.getByLabelText(deInventory.tyreStorage.actionDialog.note), { target: { value: 'Kunde wartet' } })
      fireEvent.click(screen.getByRole('button', { name: 'Bestätigen' }))
      await waitFor(() => expect(mutateAsync).toHaveBeenCalledWith({ id: 'set-1', action: 'check-out', body: expect.objectContaining({
        note: expect.stringMatching(/^Kunde wartet · Trotz Warnung ausgegeben \(.*3,6 mm.*115 Monate.*\)$/),
      }) }))
      expect(close).toHaveBeenCalledWith(false)
    })

    it('names the profile limit and the urgent state', async () => {
      renderDialog('check-out', 'vehicle-1', { ...warning, winterLimitMm: 6, belowWinter: false, urgentOther: true })
      const notice = await screen.findByTestId('tyre-outbound-warning')
      expect(notice).toHaveTextContent('Zustand dringend: Reifen prüfen')
      cleanup()
      renderDialog('check-out', 'vehicle-1', { ...warning, winterLimitMm: 6 })
      expect(await screen.findByTestId('tyre-outbound-warning')).toHaveTextContent('Profil unter 6 mm: kein Winterreifen')
    })

    it('keeps the dialog unchanged without a warning', async () => {
      renderDialog('check-out')
      await screen.findByRole('dialog')
      expect(screen.queryByTestId('tyre-outbound-warning')).toBeNull()
      fireEvent.click(screen.getByRole('button', { name: 'Bestätigen' }))
      await waitFor(() => expect(mutateAsync).toHaveBeenCalledWith({ id: 'set-1', action: 'check-out', body: expect.objectContaining({ note: undefined }) }))
    })
  })

  it.each([
    ['check-in', true], ['move', true], ['check-out', false], ['inspect', false],
  ] as const)('enables location fetching only when needed for %s', async (action, enabled) => {
    renderDialog(action)
    await screen.findByRole('dialog')
    expect(useLocations).toHaveBeenCalledWith({ enabled })
    expect(Boolean(screen.queryByRole('combobox', { name: deInventory.tyreStorage.actionDialog.location }))).toBe(enabled)
  })

  it('preselects the known rim type on Einlagern and sends only a changed one', async () => {
    render(<TyreSetActionDialog open onOpenChange={vi.fn()} tyreSetId="set-1" action="check-in" currentSet={{ rimType: 'STEEL' }} />)
    expect(await screen.findByRole('radio', { name: 'Stahlfelge' })).toBeChecked()
    fireEvent.click(screen.getByRole('radio', { name: 'Nur Reifen' }))
    fireEvent.click(screen.getByRole('combobox', { name: deInventory.tyreStorage.actionDialog.location }))
    fireEvent.click(await screen.findByRole('option', { name: 'Rack 2' }))
    fireEvent.click(screen.getByRole('button', { name: 'Bestätigen' }))
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledWith({ id: 'set-1', action: 'check-in', body: expect.objectContaining({ rimType: 'NONE' }) }))
  })

  it.each(['check-out', 'move', 'inspect'] as const)('asks for no rim type on %s', async (action) => {
    renderDialog(action)
    await screen.findByRole('dialog')
    expect(screen.queryByRole('radio', { name: 'Alufelge' })).toBeNull()
  })

  it('renders no free UUID textbox for the workshop order', async () => {
    renderDialog('check-in')
    await screen.findByRole('dialog')
    expect(screen.queryByRole('textbox', { name: /Werkstattauftrag/i })).not.toBeInTheDocument()
    expect(screen.getByRole('combobox', { name: deInventory.tyreStorage.actionDialog.workshopOrderId })).toBeVisible()
  })

  it('offers all customer storage racks for move, including the current one', async () => {
    render(<TyreSetActionDialog open onOpenChange={vi.fn()} tyreSetId="set-1" action="move" currentLocationId="rack-1" />)
    fireEvent.click(await screen.findByRole('combobox', { name: deInventory.tyreStorage.actionDialog.location }))
    expect(await screen.findByRole('option', { name: 'Rack 2' })).toBeVisible()
    expect(screen.getByRole('option', { name: 'Rack 1' })).toBeVisible()
    expect(screen.queryByRole('option', { name: 'Warehouse' })).not.toBeInTheDocument()
  })

  it('hides the current rack for check-in', async () => {
    render(<TyreSetActionDialog open onOpenChange={vi.fn()} tyreSetId="set-1" action="check-in" currentLocationId="rack-1" />)
    fireEvent.click(await screen.findByRole('combobox', { name: deInventory.tyreStorage.actionDialog.location }))
    expect(await screen.findByRole('option', { name: 'Rack 2' })).toBeVisible()
    expect(screen.queryByRole('option', { name: 'Rack 1' })).not.toBeInTheDocument()
  })

  it.each([' b-03 ', ''])('rejects the same rack with the bin "%s" at the bin field and accepts a changed bin', async (typed) => {
    render(<TyreSetActionDialog open onOpenChange={vi.fn()} tyreSetId="set-1" action="move" currentLocationId="rack-1" currentSet={{ binLabel: 'B-03' }} />)
    fireEvent.click(await screen.findByRole('combobox', { name: deInventory.tyreStorage.actionDialog.location }))
    fireEvent.click(await screen.findByRole('option', { name: 'Rack 1' }))
    fireEvent.change(screen.getByLabelText(deInventory.tyreStorage.actionDialog.bin), { target: { value: typed } })
    expect(await screen.findByRole('alert')).toHaveTextContent(deInventory.tyreStorage.actionDialog.sameBin)
    expect(screen.getByRole('button', { name: /bestätigen|confirm/i })).toBeDisabled()
    fireEvent.change(screen.getByLabelText(deInventory.tyreStorage.actionDialog.bin), { target: { value: 'C-02' } })
    await waitFor(() => expect(screen.queryByText(deInventory.tyreStorage.actionDialog.sameBin)).toBeNull())
  })

  it.each([
    ['check-in', undefined, [{ id: 'wh', code: 'WH', type: 'warehouse' }], 'noRack'],
    ['move', undefined, [{ id: 'wh', code: 'WH', type: 'warehouse' }], 'noRack'],
  ] as const)('shows the %s hint for current=%s without selectable racks', async (action, current, locations, key) => {
    useLocations.mockImplementation(() => ({ data: [...locations] }))
    render(<MemoryRouter><TyreSetActionDialog open onOpenChange={vi.fn()} tyreSetId="set-1" action={action} currentLocationId={current} /></MemoryRouter>)
    const hint = await screen.findByTestId('no-rack-hint')
    expect(hint).toHaveTextContent(deInventory.tyreStorage.actionDialog[key])
    expect(Boolean(screen.queryByRole('link', { name: deInventory.tyreStorage.actionDialog.noRackLink }))).toBe(key === 'noRack')
  })

  it('shows no rack hint while another rack can be chosen', async () => {
    render(<MemoryRouter><TyreSetActionDialog open onOpenChange={vi.fn()} tyreSetId="set-1" action="move" currentLocationId="rack-1" /></MemoryRouter>)
    await screen.findByRole('combobox', { name: deInventory.tyreStorage.actionDialog.location })
    expect(screen.queryByTestId('no-rack-hint')).toBeNull()
  })

  it.each(['check-in', 'check-out', 'inspect'] as const)('offers optional measurements for %s without nested forms or hotel photos', async (action) => {
    renderDialog(action)
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Reifenmessung erfassen' }))
    expect(screen.getByLabelText('Vorne links Geringste Profiltiefe (mm)')).toHaveValue('')
    expect(document.querySelectorAll('form')).toHaveLength(1)
    expect(document.querySelector('form form')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Bestätigen' })).not.toBeInTheDocument()
    expect(screen.getByText('Reifenfotos sind bei Reifensatz-Ereignissen derzeit nicht verfügbar.')).toBeVisible()
    expect(document.querySelector('input[type="file"]')).toBeNull()
  })

  // Regression: Einlagern dialog must preselect today's appointment for the vehicle (AUT-1127 scenario 3).
  it('preselects the vehicle order with an appointment today when Einlagern opens', async () => {
    vi.useFakeTimers({ now: new Date('2026-06-15T09:00:00.000Z'), shouldAdvanceTime: true })
    renderDialog('check-in')
    const orderCombobox = await screen.findByRole('combobox', { name: deInventory.tyreStorage.actionDialog.workshopOrderId })
    expect(orderCombobox).toHaveTextContent('WO-2026-0075')
    fireEvent.click(screen.getByRole('combobox', { name: deInventory.tyreStorage.actionDialog.location }))
    fireEvent.click(await screen.findByRole('option', { name: 'Rack 1' }))
    fireEvent.click(screen.getByRole('button', { name: 'Bestätigen' }))
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledWith({
      id: 'set-1',
      action: 'check-in',
      body: expect.objectContaining({ locationId: 'rack-1', workshopOrderId: 'order-2' }),
    }))
  })

  it('combines check-in readings with location, odometer, note and workshop order', async () => {
    const close = renderDialog('check-in')
    fireEvent.click(await screen.findByRole('combobox', { name: deInventory.tyreStorage.actionDialog.location }))
    fireEvent.click(await screen.findByRole('option', { name: 'Rack 1' }))
    fireEvent.change(screen.getByLabelText(deInventory.tyreStorage.actionDialog.odometer), { target: { value: '42000' } })
    fireEvent.change(screen.getByLabelText(deInventory.tyreStorage.actionDialog.note), { target: { value: 'Checked' } })
    fireEvent.click(screen.getByRole('combobox', { name: deInventory.tyreStorage.actionDialog.workshopOrderId }))
    fireEvent.click(await screen.findByRole('option', { name: /WO-2026-0074/ }))
    fireEvent.click(screen.getByRole('checkbox', { name: 'Reifenmessung erfassen' }))
    fillTreads()
    fireEvent.change(screen.getByLabelText('Gewichtsklasse'), { target: { value: 'OVER_3500_KG' } })
    fireEvent.click(screen.getByRole('button', { name: 'Messung speichern' }))
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledWith({ id: 'set-1', action: 'check-in', body: expect.objectContaining({
      locationId: 'rack-1', odometer: 42000, note: 'Checked', workshopOrderId: 'order-1', weightClass: 'OVER_3500_KG',
      wheels: expect.arrayContaining([expect.objectContaining({ position: 'FL', treadMiddleMm: 5.25, season: 'SUMMER' })]),
    }) }))
    expect(close).toHaveBeenCalledWith(false)
  })

  it.each(['check-out', 'inspect'] as const)('saves %s readings without a location', async (action) => {
    renderDialog(action)
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Reifenmessung erfassen' }))
    fillTreads()
    fireEvent.click(screen.getByRole('button', { name: 'Messung speichern' }))
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledWith({ id: 'set-1', action, body: expect.objectContaining({ locationId: undefined, wheels: expect.any(Array) }) }))
  })

  it('keeps server measurement errors inline and the dialog open', async () => {
    mutateAsync.mockRejectedValue({ status: 400, data: { code: 'TYRE_DOT_INVALID_WEEK', params: { position: 'FR' }, message: 'Bad Request Exception' } })
    const close = renderDialog('inspect')
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Reifenmessung erfassen' }))
    fillTreads()
    fireEvent.click(screen.getByRole('button', { name: 'Messung speichern' }))
    await waitFor(() => expect(screen.getByLabelText('Vorderachse DOT')).toHaveAttribute('aria-invalid', 'true'))
    expect(close).not.toHaveBeenCalled()
    expect(screen.queryByText('Bad Request Exception')).not.toBeInTheDocument()
  })

  it('requires a location even when check-in measurement entry is enabled', async () => {
    renderDialog('check-in')
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Reifenmessung erfassen' }))
    expect(screen.getByRole('button', { name: 'Messung speichern' })).toBeDisabled()
  })

  it('restores the ordinary submit without readings when measurement is toggled off', async () => {
    renderDialog('check-out')
    const checkbox = await screen.findByRole('checkbox', { name: 'Reifenmessung erfassen' })
    fireEvent.click(checkbox)
    fillTreads()
    fireEvent.click(checkbox)
    fireEvent.click(screen.getByRole('button', { name: 'Bestätigen' }))
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledWith({ id: 'set-1', action: 'check-out', body: { locationId: undefined, odometer: undefined, note: undefined, workshopOrderId: undefined } }))
  })

  it.each(['move'] as const)('does not offer measurements for %s', async (action) => {
    renderDialog(action)
    await screen.findByRole('dialog')
    expect(screen.queryByRole('checkbox', { name: 'Reifenmessung erfassen' })).not.toBeInTheDocument()
  })

  it('does not offer measurement entry without a vehicle', async () => {
    renderDialog('check-out', null)
    await screen.findByRole('dialog')
    expect(screen.queryByRole('checkbox', { name: 'Reifenmessung erfassen' })).not.toBeInTheDocument()
  })

  it('renders the form as the direct dialog child with the measurement footer pinned', async () => {
    renderDialog('inspect')
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Reifenmessung erfassen' }))
    const dialog = screen.getByRole('dialog')
    const form = dialog.querySelector(':scope > form')
    expect(form).not.toBeNull()
    const save = screen.getByRole('button', { name: 'Messung speichern' })
    expect(save.closest('.shrink-0')?.parentElement).toBe(form)
    expect(form?.querySelector('.dialog-body')).toContainElement(screen.getByLabelText('Vorne links Geringste Profiltiefe (mm)'))
    expect(dialog.className).toContain('max-sm:h-dvh')
    expect(dialog.className).toContain('--kb-inset')
  })

  it('uses a numeric keypad for the odometer', async () => {
    renderDialog('check-in')
    expect(await screen.findByLabelText(deInventory.tyreStorage.actionDialog.odometer)).toHaveAttribute('inputmode', 'numeric')
  })

  it('shows the location name next to its rack code', async () => {
    renderDialog('check-in')
    fireEvent.click(await screen.findByRole('combobox', { name: deInventory.tyreStorage.actionDialog.location }))
    expect(await screen.findByRole('option', { name: 'Halle A · R3' })).toBeVisible()
  })

  it('does not submit on Enter in the odometer field', async () => {
    renderDialog('check-out')
    const odometer = await screen.findByLabelText(deInventory.tyreStorage.actionDialog.odometer)
    fireEvent.change(odometer, { target: { value: '1000' } })
    fireEvent.click(screen.getByRole('checkbox', { name: 'Reifenmessung erfassen' }))
    fireEvent.keyDown(odometer, { key: 'Enter' })
    expect(mutateAsync).not.toHaveBeenCalled()
  })

  describe('odometer prefill from the workshop order (AUT-2098)', () => {
    const orderLabel = deInventory.tyreStorage.actionDialog.workshopOrderId
    const odometerLabel = deInventory.tyreStorage.actionDialog.odometer

    async function pickOrder(number: string) {
      fireEvent.click(await screen.findByRole('combobox', { name: orderLabel }))
      fireEvent.click(await screen.findByRole('option', { name: new RegExp(number) }))
    }

    it('prefills the km of the preselected order of today', async () => {
      vi.useFakeTimers({ now: new Date('2026-06-15T09:00:00.000Z'), shouldAdvanceTime: true })
      renderDialog('check-out')
      await waitFor(() => expect(screen.getByLabelText(odometerLabel)).toHaveValue('112.400'))
    })

    it('updates the prefill when the order changes and nothing was typed', async () => {
      renderDialog('check-out')
      await pickOrder('WO-2026-0074')
      await waitFor(() => expect(screen.getByLabelText(odometerLabel)).toHaveValue('98.000'))
      await pickOrder('WO-2026-0075')
      await waitFor(() => expect(screen.getByLabelText(odometerLabel)).toHaveValue('112.400'))
    })

    it('keeps a typed value when the order changes and submits it', async () => {
      renderDialog('check-out')
      fireEvent.change(await screen.findByLabelText(odometerLabel), { target: { value: '120000' } })
      await pickOrder('WO-2026-0075')
      expect(screen.getByLabelText(odometerLabel)).toHaveValue('120.000')
      fireEvent.click(screen.getByRole('button', { name: 'Bestätigen' }))
      await waitFor(() => expect(mutateAsync).toHaveBeenCalledWith(expect.objectContaining({
        body: expect.objectContaining({ odometer: 120000, workshopOrderId: 'order-2' }),
      })))
    })

    it('clears the prefill when the order is cleared', async () => {
      renderDialog('check-out')
      await pickOrder('WO-2026-0074')
      await waitFor(() => expect(screen.getByLabelText(odometerLabel)).toHaveValue('98.000'))
      fireEvent.click(screen.getByRole('button', { name: 'Werkstattauftrag entfernen' }))
      await waitFor(() => expect(screen.getByLabelText(odometerLabel)).toHaveValue(''))
    })
  })

  describe('occupied bin on Umlagern (AUT-2095)', () => {
    const occ = deInventory.tyreStorage.binOccupancy
    const binLabel = deInventory.tyreStorage.actionDialog.bin
    const location = deInventory.tyreStorage.actionDialog.location

    async function moveTo(bin: string) {
      render(<TyreSetActionDialog open onOpenChange={vi.fn()} tyreSetId="set-1" action="move" currentLocationId="rack-1" />)
      fireEvent.click(await screen.findByRole('combobox', { name: location }))
      fireEvent.click(await screen.findByRole('option', { name: 'Rack 2' }))
      fireEvent.change(screen.getByLabelText(binLabel), { target: { value: bin } })
    }

    it('warns with the set number, blocks Bestätigen until confirmed, then sends the bin', async () => {
      occupancy.current = { occupants: [{ id: 'set-4', number: 'TS-000004', customerName: 'Max Mustermann' }], suggestedBinLabel: 'R-02' }
      await moveTo('R-01')
      expect(await screen.findByText(occ.occupied.replace('{{occupants}}', 'TS-000004 (Max Mustermann)'))).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Bestätigen' })).toBeDisabled()

      fireEvent.click(screen.getByRole('checkbox', { name: occ.confirm }))
      fireEvent.click(screen.getByRole('button', { name: 'Bestätigen' }))
      await waitFor(() => expect(mutateAsync).toHaveBeenCalledTimes(1))
      expect(mutateAsync.mock.calls[0][0]).toMatchObject({ id: 'set-1', action: 'move', body: { locationId: 'rack-2', binLabel: 'R-01', confirmOccupiedBin: true } })
    })

    it('keeps Bestätigen disabled while the check of a just typed bin is running', async () => {
      await moveTo('R-01')
      expect(screen.getByRole('button', { name: 'Bestätigen' })).toBeDisabled()
      expect(screen.getByTestId('disabled-reason')).toHaveTextContent(deInventory.tyreStorage.einlagern.reason.binPending)
      await waitFor(() => expect(screen.getByRole('button', { name: 'Bestätigen' })).toBeEnabled())
    })

    it('names the occupied bin under Bestätigen until it is confirmed', async () => {
      occupancy.current = { occupants: [{ id: 'set-4', number: 'TS-000004', customerName: 'Max Mustermann' }], suggestedBinLabel: 'R-02' }
      await moveTo('R-01')
      await screen.findByRole('checkbox', { name: occ.confirm })
      await waitFor(() => expect(screen.getByTestId('disabled-reason')).toHaveTextContent(deInventory.tyreStorage.einlagern.reason.binOccupied))
      fireEvent.click(screen.getByRole('checkbox', { name: occ.confirm }))
      await waitFor(() => expect(screen.queryByTestId('disabled-reason')).toBeNull())
    })

    it('names the running and the occupied bin check under the measurement save button too', async () => {
      occupancy.current = { occupants: [{ id: 'set-4', number: 'TS-000004', customerName: 'Max Mustermann' }], suggestedBinLabel: 'R-02' }
      render(<TyreSetActionDialog open onOpenChange={vi.fn()} tyreSetId="set-1" action="check-in" vehicleId="vehicle-1" />)
      fireEvent.click(await screen.findByRole('combobox', { name: location }))
      fireEvent.click(await screen.findByRole('option', { name: 'Rack 1' }))
      fireEvent.click(screen.getByRole('checkbox', { name: 'Reifenmessung erfassen' }))
      fireEvent.change(screen.getByLabelText(binLabel), { target: { value: 'R-01' } })
      const save = screen.getByRole('button', { name: 'Messung speichern' })
      expect(save).toBeDisabled()
      expect(screen.getByTestId('disabled-reason')).toHaveTextContent(deInventory.tyreStorage.einlagern.reason.binPending)
      expect(save).toHaveAccessibleDescription(deInventory.tyreStorage.einlagern.reason.binPending)
      await screen.findByRole('checkbox', { name: occ.confirm })
      await waitFor(() => expect(screen.getByTestId('disabled-reason')).toHaveTextContent(deInventory.tyreStorage.einlagern.reason.binOccupied))
      expect(mutateAsync).not.toHaveBeenCalled()
    })

    it('asks when the server finds the bin taken meanwhile and moves after "Trotzdem belegen" (AUT-4187)', async () => {
      mutateAsync.mockRejectedValueOnce({ status: 409, data: { code: 'TYRE_BIN_OCCUPIED', params: { bin: 'R-01', occupant: 'Huber', freeBin: 'R-05' } } })
      await moveTo('R-01')
      await waitFor(() => expect(screen.getByRole('button', { name: 'Bestätigen' })).toBeEnabled())
      fireEvent.click(screen.getByRole('button', { name: 'Bestätigen' }))

      const ask = await screen.findByRole('alertdialog', { name: occ.takenTitle })
      expect(ask).toHaveTextContent('Fach R-01 ist gerade von Huber belegt. R-05 ist frei.')
      fireEvent.click(within(ask).getByRole('button', { name: occ.confirm }))

      await waitFor(() => expect(mutateAsync).toHaveBeenCalledTimes(2))
      expect(mutateAsync.mock.calls[1][0].body).toMatchObject({ binLabel: 'R-01', confirmOccupiedBin: true })
    })

    it('treats another spelling of the own bin as the same bin (AUT-4187)', async () => {
      render(<TyreSetActionDialog open onOpenChange={vi.fn()} tyreSetId="set-1" action="move" currentLocationId="rack-1" currentSet={{ binLabel: 'Z-01' }} />)
      fireEvent.click(await screen.findByRole('combobox', { name: location }))
      fireEvent.click(await screen.findByRole('option', { name: 'Rack 1' }))
      fireEvent.change(screen.getByLabelText(binLabel), { target: { value: 'z-1' } })
      expect(screen.getByText(deInventory.tyreStorage.actionDialog.sameBin)).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Bestätigen' })).toBeDisabled()
    })

    it('offers no suggestion that is only another spelling of the typed bin (AUT-4187)', async () => {
      occupancy.current = { occupants: [], suggestedBinLabel: 'Z-01' }
      await moveTo('z-1')
      expect(screen.queryByRole('button', { name: occ.suggest.replace('{{bin}}', 'Z-01') })).not.toBeInTheDocument()
    })

    it('asks for the suggestion of the moved set, so its own bin is not offered (AUT-4187)', async () => {
      await moveTo('R-01')
      await waitFor(() => expect(occupancyParams).toHaveBeenLastCalledWith(expect.objectContaining({ binLabel: 'R-01', movingSetId: 'set-1' })))
    })

    it('fills the suggested free bin and needs no confirmation for it', async () => {
      await moveTo('R-01')
      fireEvent.click(await screen.findByRole('button', { name: occ.suggest.replace('{{bin}}', 'R-02') }))
      expect(screen.getByLabelText(binLabel)).toHaveValue('R-02')
      expect(screen.queryByRole('checkbox', { name: occ.confirm })).not.toBeInTheDocument()
      await waitFor(() => expect(screen.getByRole('button', { name: 'Bestätigen' })).toBeEnabled())
      fireEvent.click(screen.getByRole('button', { name: 'Bestätigen' }))
      await waitFor(() => expect(mutateAsync).toHaveBeenCalledTimes(1))
      expect(mutateAsync.mock.calls[0][0].body).toMatchObject({ binLabel: 'R-02' })
    })
  })
})
