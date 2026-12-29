import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { toLocalDateTimeInput } from './loaner-datetime'
import { LoanerHandOverDialog } from './LoanerHandOverDialog'
import { loanerDay } from './loaner-due-dates'

const handOver = vi.fn()
const lastOdometer = vi.hoisted(() => ({ data: undefined as { odometer: number } | undefined }))
const sticker = vi.hoisted(() => ({ pickerl: undefined as { dueMonth: string; latestValidUntil: string } | undefined }))
const downscale = vi.hoisted(() => vi.fn<(file: File) => Promise<string>>())

vi.mock('./loaner-damage', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./loaner-damage')>()),
  downscalePhoto: downscale,
}))

vi.mock('@/api/loaner-vehicles', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/loaner-vehicles')>()),
  useLoanerLastOdometer: () => lastOdometer,
  useLoanerBooking: () => ({ data: { loanerVehicle: { pickerl: sticker.pickerl } } }),
  useLoanerVehicleDamages: () => ({ data: { data: [] } }),
  useHandOverLoanerBooking: () => ({ mutateAsync: handOver, isPending: false }),
}))

const protocol = vi.hoisted(() => ({ data: undefined as { terms: { deductibleCents: number | null } | null } | undefined }))
vi.mock('@/api/loaner-protocol', () => ({ useLoanerProtocol: () => protocol }))
vi.mock('./LoanerSignDialog', () => ({ LoanerSignDialog: ({ phase }: { phase: string }) => <div data-testid='sign-dialog'>{phase}</div> }))

const booking = { id: 'b1', loanerVehicleId: 'lv1', plannedFrom: new Date().toISOString(), plannedTo: new Date(Date.now() + 86_400_000).toISOString() }

function renderDialog(onClose = vi.fn()) {
  handOver.mockClear()
  render(
    <QueryClientProvider client={new QueryClient()}>
      <LoanerHandOverDialog booking={booking} onClose={onClose} />
    </QueryClientProvider>,
  )
}

describe('LoanerHandOverDialog field errors', () => {
  it('drops "Kilometerstand fehlt" and "Tankfüllung fehlt" as soon as the fields are filled', () => {
    renderDialog()
    fireEvent.click(screen.getByRole('button', { name: 'Übergabe speichern' }))
    expect(screen.getByText('Kilometerstand fehlt')).toBeInTheDocument()
    expect(screen.getByText('Tankfüllung fehlt')).toBeInTheDocument()

    fireEvent.change(document.getElementById('handover-odometer') as HTMLInputElement, { target: { value: '12000' } })
    expect(screen.queryByText('Kilometerstand fehlt')).toBeNull()
    expect(screen.getByText('Tankfüllung fehlt')).toBeInTheDocument()

    fireEvent.click(screen.getAllByRole('radio')[0])
    expect(screen.queryByText('Tankfüllung fehlt')).toBeNull()
  })
})

function fillProtocol() {
  fireEvent.change(document.getElementById('handover-odometer') as HTMLInputElement, { target: { value: '12000' } })
  fireEvent.click(screen.getAllByRole('radio')[0])
  fireEvent.click(screen.getByRole('checkbox', { name: 'Führerschein geprüft' }))
  fireEvent.click(screen.getByRole('checkbox', { name: 'Ohne Ablaufdatum' }))
}

const save = () => fireEvent.click(screen.getByRole('button', { name: 'Übergabe speichern' }))

describe('LoanerHandOverDialog begun damage (AUT-3980)', () => {
  it('sends a damage that was entered but not added', async () => {
    renderDialog()
    fillProtocol()
    fireEvent.click(screen.getByRole('button', { name: 'Dach' }))
    fireEvent.change(screen.getByLabelText('Beschreibung'), { target: { value: ' Delle ' } })
    save()
    await vi.waitFor(() => expect(handOver).toHaveBeenCalledTimes(1))
    expect(handOver.mock.calls[0][0].data.newDamages).toEqual([{ zone: 'ROOF', note: 'Delle', photoDataUrl: undefined }])
  })

  it('blocks a damage without description and focuses the field', () => {
    renderDialog()
    fillProtocol()
    fireEvent.click(screen.getByRole('button', { name: 'Dach' }))
    save()
    expect(screen.getByText('Beschreibung eingeben')).toBeInTheDocument()
    expect(screen.getByLabelText('Beschreibung')).toHaveFocus()
    expect(handOver).not.toHaveBeenCalled()
  })

  function pickPhoto() {
    let resolve: (url: string) => void = () => {}
    downscale.mockReturnValueOnce(new Promise<string>((done) => (resolve = done)))
    fireEvent.change(screen.getByTestId('loaner-damage-photo-input'), { target: { files: [new File(['x'], 'a.jpg')] } })
    return (url: string) => act(async () => resolve(url))
  }

  it('does not save while the photo is processed, then sends it', async () => {
    renderDialog()
    fillProtocol()
    fireEvent.click(screen.getByRole('button', { name: 'Dach' }))
    fireEvent.change(screen.getByLabelText('Beschreibung'), { target: { value: 'Delle' } })
    const finish = pickPhoto()
    const button = screen.getByRole('button', { name: 'Übergabe speichern' })
    expect(button).toBeDisabled()
    expect(button).toHaveAccessibleDescription('Foto wird verarbeitet …')
    expect(screen.getByRole('button', { name: 'Schaden hinzufügen' })).toBeDisabled()
    save()
    expect(handOver).not.toHaveBeenCalled()

    await finish('data:image/jpeg;base64,AA')
    save()
    await vi.waitFor(() => expect(handOver).toHaveBeenCalledTimes(1))
    expect(handOver.mock.calls[0][0].data.newDamages).toMatchObject([{ photoDataUrl: 'data:image/jpeg;base64,AA' }])
  })

  it('asks before discarding a photo in processing and ignores it after the entry is cleared', async () => {
    const onClose = vi.fn()
    renderDialog(onClose)
    const finish = pickPhoto()
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
    fireEvent.click(screen.getByRole('button', { name: 'Weiter bearbeiten' }))
    expect(onClose).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: 'Eingabe verwerfen' }))
    await finish('data:image/jpeg;base64,AA')
    expect(screen.queryByRole('img', { name: 'Schadensfoto' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Eingabe verwerfen' })).toBeNull()
  })

  it('closes an untouched dialog at once on Escape', () => {
    const onClose = vi.fn()
    renderDialog(onClose)
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('closes at once when only the last reading is prefilled', () => {
    lastOdometer.data = { odometer: 15000 }
    const onClose = vi.fn()
    renderDialog(onClose)
    expect(document.getElementById('handover-odometer')).toHaveValue('15.000')
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(1)
    lastOdometer.data = undefined
  })

  it('asks before Escape or Cancel throws entries away', () => {
    const onClose = vi.fn()
    renderDialog(onClose)
    fillProtocol()
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
    fireEvent.click(screen.getByRole('button', { name: 'Weiter bearbeiten' }))
    expect(onClose).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Abbrechen' }))
    fireEvent.click(screen.getByRole('button', { name: 'Verwerfen' }))
    expect(onClose).toHaveBeenCalledTimes(1)
  })
})

describe('LoanerHandOverDialog after the planned end (AUT-4002)', () => {
  const DAY = 24 * 60 * 60 * 1000
  const fromNow = (days: number) => new Date(Date.now() + days * DAY).toISOString()

  function renderLate(days: number) {
    handOver.mockClear()
    const late = { id: 'b1', loanerVehicleId: 'lv1', plannedFrom: fromNow(-days - 1), plannedTo: fromNow(-1) }
    render(
      <QueryClientProvider client={new QueryClient()}>
        <LoanerHandOverDialog booking={late} onClose={vi.fn()} />
      </QueryClientProvider>,
    )
    fillProtocol()
  }

  const newEnd = () => screen.getByLabelText('Neues Rückgabedatum *') as HTMLInputElement

  it('proposes a new end in the future and sends it', async () => {
    renderLate(2)
    expect(new Date(newEnd().value).getTime()).toBeGreaterThan(Date.now() + DAY)
    const proposed = new Date(newEnd().value).toISOString()
    save()
    await vi.waitFor(() => expect(handOver).toHaveBeenCalledTimes(1))
    expect(handOver.mock.calls[0][0].data.plannedTo).toBe(proposed)
  })

  it('does not save without a new end in the future', () => {
    renderLate(2)
    fireEvent.change(newEnd(), { target: { value: '' } })
    save()
    expect(screen.getByText('Das Ende liegt in der Vergangenheit.')).toBeInTheDocument()
    expect(handOver).not.toHaveBeenCalled()
  })

  it('needs the confirmation when the new end makes the loan longer than 14 days', async () => {
    renderLate(2)
    fireEvent.change(newEnd(), { target: { value: toLocalDateTimeInput(fromNow(30)) } })
    save()
    expect(handOver).not.toHaveBeenCalled()
    expect(screen.getByRole('alert')).toHaveTextContent('Lange Leihdauer bestätigen')
    fireEvent.click(screen.getByRole('checkbox', { name: 'Länger als 14 Tage bestätigen' }))
    save()
    await vi.waitFor(() => expect(handOver).toHaveBeenCalledTimes(1))
    expect(handOver.mock.calls[0][0].data.confirmLongPeriod).toBe(true)
  })

  it('asks for no new end before the planned one', () => {
    renderDialog()
    expect(screen.queryByTestId('handover-new-end')).toBeNull()
  })
})

describe('LoanerHandOverDialog Pickerl (AUT-3997)', () => {
  // Days relative to today, so the fixtures never age.
  const day = (offset: number) => loanerDay(new Date(Date.now() + offset * 86_400_000)) as string

  afterEach(() => {
    sticker.pickerl = undefined
  })

  it('WHEN the tolerance period is over THEN the hand-over is blocked with a reason', () => {
    sticker.pickerl = { dueMonth: '2024-01', latestValidUntil: '2024-05-31' }
    renderDialog()
    const button = screen.getByRole('button', { name: 'Übergabe speichern' })
    expect(button).toBeDisabled()
    expect(button).toHaveAccessibleDescription('Pickerl abgelaufen: Übergabe gesperrt')
    expect(screen.getByRole('alert')).toHaveTextContent('Pickerl abgelaufen 01/2024 · Übergabe nur bis 31.05.2024')
  })

  it('WHEN the Pickerl expired inside the tolerance period THEN it warns and allows the hand-over', () => {
    sticker.pickerl = { dueMonth: day(-40).slice(0, 7), latestValidUntil: day(40) }
    renderDialog()
    expect(screen.getByTestId('loaner-handover-pickerl')).toHaveTextContent('Pickerl abgelaufen')
    expect(screen.getByRole('button', { name: 'Übergabe speichern' })).toBeEnabled()
  })

  it('WHEN no due date is known THEN nothing is shown', () => {
    renderDialog()
    expect(screen.queryByTestId('loaner-handover-pickerl')).toBeNull()
  })
})

describe('LoanerHandOverDialog loan conditions (AUT-3992)', () => {
  const warning = 'Kein Selbstbehalt hinterlegt'

  it('warns when the conditions have no deductible, and closes after saving', async () => {
    protocol.data = { terms: null }
    const onClose = vi.fn()
    renderDialog(onClose)
    expect(screen.getByText(warning, { exact: false })).toBeInTheDocument()
    fillProtocol()
    save()
    await vi.waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(screen.queryByTestId('sign-dialog')).toBeNull()
    protocol.data = undefined
  })

  it('offers to sign right after saving when terms are approved', async () => {
    protocol.data = { terms: { deductibleCents: 50000 } }
    const onClose = vi.fn()
    renderDialog(onClose)
    expect(screen.queryByText(warning, { exact: false })).toBeNull()
    fillProtocol()
    save()
    expect(await screen.findByTestId('sign-dialog')).toHaveTextContent('HANDOVER')
    expect(onClose).not.toHaveBeenCalled()
    protocol.data = undefined
  })
})
