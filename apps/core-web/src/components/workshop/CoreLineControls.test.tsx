import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as coreApi from '@/api/workshop-core-lines'
import { initI18n } from '@/lib/i18n'
import { CoreLineControls } from './CoreLineControls'
import { CoreLineSettingsContext, TaskCoreLinesContext, type CoreLineSettings } from './line-tax-rates-context'
import type { TaskLineItem } from './TaskLineItemEditor'

vi.mock('@/api/workshop-core-lines')
vi.mock('@/features/actions/use-action-access', () => ({ useActionAccess: () => null }))

const part: TaskLineItem = { id: 'part-1', type: 'PART', itemNo: 'ALT-1', description: 'Lichtmaschine', qty: 1, unitPrice: 400 }

const AT: CoreLineSettings = { country: 'AT', coreValueAt: false, flatRateFarmer: false }
const DE: CoreLineSettings = { country: 'DE', coreValueAt: false, flatRateFarmer: false }

const add = vi.fn().mockResolvedValue({})
const setValue = vi.fn().mockResolvedValue({})

function show(settings: CoreLineSettings, item: TaskLineItem = part, lineItems: TaskLineItem[] = [item]) {
  render(
    <CoreLineSettingsContext.Provider value={settings}>
      <TaskCoreLinesContext.Provider value={lineItems}>
        <CoreLineControls item={item} readOnly={false} orderId='order-1' taskId='task-1' />
      </TaskCoreLinesContext.Provider>
    </CoreLineSettingsContext.Provider>,
  )
}

const openPanel = () => fireEvent.click(screen.getByRole('button', { name: 'Altteil / Pfand: Lichtmaschine' }))
const kinds = () => Array.from((screen.getByLabelText('Art') as HTMLSelectElement).options, (option) => option.text)

describe('CoreLineControls (AUT-644)', () => {
  beforeEach(async () => {
    await initI18n()
    vi.clearAllMocks()
    vi.mocked(coreApi.useAddWorkshopCoreLine).mockReturnValue({ mutateAsync: add, isPending: false } as never)
    vi.mocked(coreApi.useSetWorkshopCoreValue).mockReturnValue({ mutateAsync: setValue, isPending: false } as never)
  })
  afterEach(cleanup)

  it('AT without the setting offers no core value line and no Altteil value field', () => {
    show(AT, { ...part, lineKind: 'PART_EXCHANGE' })
    openPanel()

    expect(kinds()).toEqual(['Altteilpfand', 'Batteriepfand'])
    expect(screen.queryByLabelText('Wert des Altteils netto (EUR)')).toBeNull()
  })

  it('AT with the setting offers it with an empty amount that must be entered', () => {
    show({ ...AT, coreValueAt: true })
    openPanel()
    fireEvent.change(screen.getByLabelText('Art'), { target: { value: 'CORE_VALUE_AT' } })

    expect(screen.getByLabelText('Betrag netto (EUR)')).toHaveValue('')
    expect(screen.getByRole('button', { name: 'Zeile hinzufügen' })).toBeDisabled()
    expect(screen.getByText('Betrag eingeben')).toBeInTheDocument()
  })

  it('does not offer a deposit the part already has', () => {
    show(AT, part, [part, { ...part, id: 'core-1', type: 'FEE', lineKind: 'CORE_CHARGE', linkedLineId: 'part-1' }])
    openPanel()

    expect(kinds()).toEqual(['Batteriepfand'])
  })

  it('adds a core charge with the catalog default', () => {
    show(AT)
    openPanel()
    fireEvent.click(screen.getByRole('button', { name: 'Zeile hinzufügen' }))

    expect(add).toHaveBeenCalledWith({
      orderId: 'order-1',
      taskId: 'task-1',
      lineItemId: 'part-1',
      kind: 'CORE_CHARGE',
      amountNet: undefined,
    })
  })

  it('DE saves the actual value of the old part', () => {
    show(DE, { ...part, lineKind: 'PART_EXCHANGE' })
    openPanel()
    fireEvent.change(screen.getByLabelText('Wert des Altteils netto (EUR)'), { target: { value: '80,50' } })
    fireEvent.click(screen.getByRole('button', { name: 'Wert speichern' }))

    expect(setValue).toHaveBeenCalledWith(expect.objectContaining({ lineItemId: 'part-1', coreValueNet: 80.5 }))
  })

  it('DE flat-rate farmer: shows the manual hint instead of the value field', () => {
    show({ ...DE, flatRateFarmer: true }, { ...part, lineKind: 'PART_EXCHANGE' })
    openPanel()

    expect(screen.getByText('§ 24: manuell mit Steuerberater klären')).toBeInTheDocument()
    expect(screen.queryByLabelText('Wert des Altteils netto (EUR)')).toBeNull()
  })

  it('DE starter battery: the deposit is billed only once the user says no old battery came back', () => {
    show(DE, { ...part, starterBattery: true })
    expect(add).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: 'Keine Altbatterie zurück: Pfand 7,50 € berechnen' }))

    expect(add).toHaveBeenCalledWith(expect.objectContaining({ lineItemId: 'part-1', kind: 'BATTERY_DEPOSIT' }))
  })

  it('offers no battery deposit in Austria or once the line has one', () => {
    show(AT, { ...part, starterBattery: true })
    expect(screen.queryByText(/Keine Altbatterie zurück/)).toBeNull()
    cleanup()

    const deposit: TaskLineItem = { ...part, id: 'dep-1', type: 'FEE', lineKind: 'BATTERY_DEPOSIT', linkedLineId: 'part-1' }
    const battery = { ...part, starterBattery: true }
    show(DE, battery, [battery, deposit])
    expect(screen.queryByText(/Keine Altbatterie zurück/)).toBeNull()
  })

  it('tells how to drop the deposit when the old part is handed over at once', () => {
    show(AT, { ...part, id: 'core-1', type: 'FEE', lineKind: 'CORE_CHARGE', linkedLineId: 'part-1' })

    expect(screen.getByText('Altteil sofort abgegeben? Zeile löschen.')).toBeInTheDocument()
  })
})
