import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { changeUiLanguage, ensureNamespaceLoaded } from '@/lib/i18n'
import { viennaToday } from '@/lib/remaining-days'
import { LoanerHandOverDialog } from './LoanerHandOverDialog'

const handOver = vi.fn()

vi.mock('@/api/loaner-vehicles', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/loaner-vehicles')>()),
  useLoanerBooking: () => ({ data: undefined }),
  useLoanerLastOdometer: () => ({ data: undefined }),
  useLoanerVehicleDamages: () => ({ data: { data: [] } }),
  useHandOverLoanerBooking: () => ({ mutateAsync: handOver, isPending: false }),
}))

const booking = { id: 'b1', loanerVehicleId: 'lv1', plannedFrom: new Date().toISOString(), plannedTo: new Date(Date.now() + 86_400_000).toISOString() }

/** `TT.MM.JJJJ`, `years` from today in the workshop time zone. */
function dateInput(years: number) {
  const [year, month, day] = viennaToday().split('-')
  return `${day === '29' && month === '02' ? '28' : day}.${month}.${Number(year) + years}`
}

const type = (id: string, value: string) => fireEvent.change(document.getElementById(id) as HTMLInputElement, { target: { value } })
const tick = (name: string) => fireEvent.click(screen.getByRole('checkbox', { name }))
const save = () => fireEvent.click(screen.getByRole('button', { name: 'Übergabe speichern' }))

function renderDialog() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <LoanerHandOverDialog booking={booking} onClose={vi.fn()} />
    </QueryClientProvider>,
  )
  type('handover-odometer', '12000')
  fireEvent.click(screen.getAllByRole('radio')[0])
  tick('Führerschein geprüft')
}

function fillIdentity(prefix: string, name: string) {
  type(`${prefix}-name`, name)
  type(`${prefix}-street`, 'Ringstraße 1')
  type(`${prefix}-zip`, '1010')
  type(`${prefix}-city`, 'Wien')
}

const sent = async () => {
  await vi.waitFor(() => expect(handOver).toHaveBeenCalledTimes(1))
  return handOver.mock.calls[0][0].data
}

describe('LoanerHandOverDialog drivers (AUT-3990)', () => {
  beforeEach(() => handOver.mockReset())

  it('preselects the customer as driver and requires "valid until"', async () => {
    renderDialog()
    expect(screen.getByRole('checkbox', { name: 'Fahrer ist der Kunde' })).toBeChecked()
    expect(screen.queryByLabelText('Name')).toBeNull()
    save()
    expect(screen.getByText('Angabe fehlt')).toBeInTheDocument()
    expect(handOver).not.toHaveBeenCalled()

    type('handover-driver-0-valid-until', dateInput(2))
    type('handover-driver-0-class', 'B')
    save()
    const data = await sent()
    expect(data.drivers).toEqual([{ isCustomer: true, licenceClass: 'B', licenceValidUntil: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) }])
    expect(data.abroadAllowed).toBe(false)
  })

  it('blocks the hand-over for an expired licence and says why', () => {
    renderDialog()
    type('handover-driver-0-valid-until', dateInput(-1))
    expect(screen.getByRole('button', { name: 'Übergabe speichern' })).toBeDisabled()
    expect(screen.getAllByText('Führerschein abgelaufen')).toHaveLength(2)
  })

  it('does not block for "no expiry", also after an expired date', async () => {
    renderDialog()
    type('handover-driver-0-valid-until', dateInput(-1))
    tick('Ohne Ablaufdatum')
    expect(screen.getByRole('button', { name: 'Übergabe speichern' })).toBeEnabled()
    save()
    expect((await sent()).drivers).toEqual([{ isCustomer: true, licenceNoExpiry: true }])
  })

  it('asks another driver and each further driver for name and address', async () => {
    renderDialog()
    tick('Fahrer ist der Kunde')
    tick('Ohne Ablaufdatum')
    save()
    expect(screen.getAllByText('Angabe fehlt')).toHaveLength(4)
    expect(handOver).not.toHaveBeenCalled()

    fillIdentity('handover-driver-0', 'Anna Beispiel')
    fireEvent.click(screen.getByRole('button', { name: 'Weiteren Fahrer hinzufügen' }))
    fillIdentity('handover-driver-1', 'Ben Beispiel')
    fireEvent.click(screen.getAllByRole('checkbox', { name: 'Ohne Ablaufdatum' })[1])
    save()
    const data = await sent()
    expect(data.drivers).toEqual([
      expect.objectContaining({ name: 'Anna Beispiel', addressStreet: 'Ringstraße 1', addressZip: '1010', addressCity: 'Wien' }),
      expect.objectContaining({ name: 'Ben Beispiel', licenceNoExpiry: true }),
    ])
  })

  it('removes a further driver again', () => {
    renderDialog()
    fireEvent.click(screen.getByRole('button', { name: 'Weiteren Fahrer hinzufügen' }))
    fireEvent.click(screen.getByRole('button', { name: 'Fahrer entfernen' }))
    expect(screen.queryByText('Weiterer Fahrer 1')).toBeNull()
  })

  it('needs the countries for a trip abroad and sends them', async () => {
    renderDialog()
    tick('Ohne Ablaufdatum')
    tick('Auslandsfahrt erlaubt')
    save()
    expect(screen.getByText('Angabe fehlt')).toBeInTheDocument()
    expect(handOver).not.toHaveBeenCalled()

    type('handover-countries', 'Kroatien')
    save()
    expect(await sent()).toMatchObject({ abroadAllowed: true, abroadCountries: 'Kroatien' })
  })

  it('shows the fields in English', async () => {
    await changeUiLanguage('en')
    await ensureNamespaceLoaded('workshop')
    try {
      render(
        <QueryClientProvider client={new QueryClient()}>
          <LoanerHandOverDialog booking={booking} onClose={vi.fn()} />
        </QueryClientProvider>,
      )
      expect(screen.getByRole('checkbox', { name: 'Customer drives' })).toBeChecked()
      expect(screen.getByRole('checkbox', { name: 'Trip abroad allowed' })).toBeInTheDocument()
      expect(screen.getByLabelText('Valid until')).toBeInTheDocument()
    } finally {
      await changeUiLanguage('de')
    }
  })
})
