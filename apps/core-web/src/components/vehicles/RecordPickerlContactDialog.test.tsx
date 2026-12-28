import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import { deVehicles } from '@/test/de-vehicles'
import { followUpInDays } from './pickerl-follow-up'
import { RecordPickerlContactDialog } from './RecordPickerlContactDialog'

const { mutateAsync, role, history } = vi.hoisted(() => ({
  mutateAsync: vi.fn(),
  history: {
    current: { data: undefined, isLoading: false, isError: false } as {
      data?: { data: unknown[]; open_follow_up_on: string | null }
      isLoading: boolean
      isError: boolean
    },
  },
  role: { current: 'ADMIN' as 'ADMIN' | 'DEMO' },
}))

vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(role.current) }))
vi.mock('@/api/vehicles', () => ({
  useRecordPickerlContact: () => ({ mutateAsync, isPending: false }),
  usePickerlContacts: () => history.current,
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const GRANT_LABEL = 'Kunde willigt in Telefon-Erinnerungen ein (Pickerl/Service)'

function renderDialog(phoneConsentAllowed: boolean) {
  return render(
    <RecordPickerlContactDialog
      vehicleId='v-1'
      plate='W-1'
      phoneConsentAllowed={phoneConsentAllowed}
      open
      onOpenChange={vi.fn()}
    />,
  )
}

function chooseOutcome(outcome: string) {
  fireEvent.click(screen.getByRole('combobox', { name: /Ergebnis/ }))
  fireEvent.click(screen.getByRole('option', { name: outcome }))
}

describe('RecordPickerlContactDialog required fields (AUT-3699)', () => {
  afterEach(() => {
    cleanup()
    mutateAsync.mockReset()
  })

  it('does not save without a result, names it at the field and focuses it', () => {
    renderDialog(true)
    const save = screen.getByRole('button', { name: 'Speichern' }) as HTMLButtonElement
    expect(save.disabled).toBe(false)
    expect(screen.queryByRole('alert')).toBeNull()
    fireEvent.click(save)
    const field = screen.getByRole('combobox', { name: /Ergebnis/ })
    expect(screen.getByRole('alert').textContent).toBe(deVehicles.followUp.outcomeRequired)
    expect(field.getAttribute('aria-invalid')).toBe('true')
    expect(field.getAttribute('aria-required')).toBe('true')
    expect(field.getAttribute('aria-describedby')).toBe(screen.getByRole('alert').id)
    expect(document.activeElement).toBe(field)
    expect(mutateAsync).not.toHaveBeenCalled()
  })

  it('names the missing reason and focuses it once the result is chosen', () => {
    renderDialog(false)
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))
    expect(screen.getAllByRole('alert')).toHaveLength(2)
    chooseOutcome('Erreicht')
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))
    expect(screen.getByRole('alert').textContent).toBe(deVehicles.pickerlDue.contactDialog.noConsentReasonRequired)
    expect(document.activeElement?.id).toBe('pickerl-contact-no-consent-reason')
    expect(mutateAsync).not.toHaveBeenCalled()
  })

  it('offers the same results as the warranty dialog and no "no result" entry', () => {
    renderDialog(true)
    fireEvent.click(screen.getByRole('combobox', { name: /Ergebnis/ }))
    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual(
      Object.values(deVehicles.followUp.outcomes),
    )
  })
})

describe('RecordPickerlContactDialog consent grant', () => {
  afterEach(() => {
    cleanup()
    mutateAsync.mockReset()
    role.current = 'ADMIN'
  })

  it('offers the grant checkbox only without active consent and with the consent permission', () => {
    renderDialog(false)
    expect(screen.getByLabelText(GRANT_LABEL)).toBeTruthy()
    cleanup()
    renderDialog(true)
    expect(screen.queryByLabelText(GRANT_LABEL)).toBeNull()
    cleanup()
    role.current = 'DEMO'
    renderDialog(false)
    expect(screen.queryByLabelText(GRANT_LABEL)).toBeNull()
  })

  it('sends the grant with wording and no reason, replacing the reason requirement', async () => {
    mutateAsync.mockResolvedValue({})
    renderDialog(false)
    chooseOutcome('Erreicht')
    fireEvent.click(screen.getByLabelText(GRANT_LABEL))
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledTimes(1))
    expect(mutateAsync.mock.calls[0][0]).toMatchObject({
      vehicleId: 'v-1',
      grant_phone_consent: true,
      phone_consent_text_version: 'pickerl-phone-v1',
    })
    expect(mutateAsync.mock.calls[0][0].no_consent_reason).toBeUndefined()
  })
})

describe('RecordPickerlContactDialog customer block (AUT-3681)', () => {
  afterEach(() => {
    cleanup()
    mutateAsync.mockReset()
  })

  const show = (doNotContact: boolean) =>
    render(
      <RecordPickerlContactDialog
        vehicleId='v-1'
        plate='W-1'
        phoneConsentAllowed={false}
        customerHint={{ block_level: 'ALL', block_reason: 'Zahlungsausfall', do_not_contact: doNotContact }}
        open
        onOpenChange={vi.fn()}
      />,
    )

  it('names a banned contact and blocks saving', () => {
    show(true)
    screen.getByText('Nicht kontaktieren')
    screen.getByText('Zahlungsausfall')
    expect(screen.getByTestId('disabled-reason').textContent).toBe('Werbliche Kontakte sind für diesen Kunden gesperrt.')
    const save = screen.getByRole('button', { name: 'Speichern' }) as HTMLButtonElement
    expect(save.disabled).toBe(true)
    expect(save.getAttribute('aria-describedby')).toBe('pickerl-contact-ban-reason')
    expect(screen.queryByLabelText(GRANT_LABEL)).toBeNull()
  })

  it('shows the block but stays usable without a contact ban', () => {
    show(false)
    screen.getByText('Zahlungsausfall')
    expect(screen.queryByText('Nicht kontaktieren')).toBeNull()
    expect(screen.queryByTestId('disabled-reason')).toBeNull()
    fireEvent.click(screen.getByLabelText(GRANT_LABEL))
    expect((screen.getByRole('button', { name: 'Speichern' }) as HTMLButtonElement).disabled).toBe(false)
  })
})

describe('RecordPickerlContactDialog appointment result (AUT-3662)', () => {
  afterEach(() => {
    cleanup()
    mutateAsync.mockReset()
  })

  async function save(outcome: string) {
    const onOpenChange = vi.fn()
    render(
      <RecordPickerlContactDialog vehicleId='v-1' plate='W-1' phoneConsentAllowed open onOpenChange={onOpenChange} />,
    )
    chooseOutcome(outcome)
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledTimes(1))
    return onOpenChange
  }

  it('closes with the saved result "Termin vereinbart"', async () => {
    mutateAsync.mockResolvedValue({})
    const closed = await save('Termin vereinbart')
    await waitFor(() => expect(closed).toHaveBeenCalledWith(false, 'APPOINTMENT_BOOKED'))
  })

  it('passes the chosen result of other saves', async () => {
    mutateAsync.mockResolvedValue({})
    const closed = await save('Nicht erreicht')
    await waitFor(() => expect(closed).toHaveBeenCalledWith(false, 'NO_ANSWER'))
  })

  it('stays open after a failed save', async () => {
    mutateAsync.mockRejectedValue(new Error('nope'))
    expect(await save('Termin vereinbart')).not.toHaveBeenCalled()
  })
})

describe('RecordPickerlContactDialog history and open follow-up (AUT-3671)', () => {
  const entry = {
    id: 'log-1',
    contacted_at: '2026-01-07T09:00:00.000Z',
    channel: 'PHONE',
    outcome: 'APPOINTMENT_BOOKED',
    note: 'Kommt am 8.1.',
    follow_up_on: '2026-01-08',
    actor_name: 'Max Berater',
  }
  const loaded = (data: unknown[], open: string | null) => ({
    data: { data, open_follow_up_on: open },
    isLoading: false,
    isError: false,
  })

  afterEach(() => {
    cleanup()
    mutateAsync.mockReset()
    history.current = { data: undefined, isLoading: false, isError: false }
  })

  const followUpInput = () => screen.getByLabelText('Wiedervorlage am') as HTMLInputElement

  async function submit() {
    mutateAsync.mockResolvedValue({})
    chooseOutcome('Erreicht')
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledTimes(1))
    return mutateAsync.mock.calls[0][0]
  }

  it('shows date, person, channel, result and note of earlier contacts', () => {
    history.current = loaded([entry], null)
    renderDialog(true)
    const text = screen.getByRole('region', { name: 'Verlauf' }).textContent
    expect(text).toContain('Telefon · Termin vereinbart')
    expect(text).toContain('07.01.2026')
    expect(text).toContain('Max Berater')
    expect(text).toContain('Kommt am 8.1.')
    expect(text).toContain('Wiedervorlage 08.01.2026')
  })

  it('says so when there is no contact yet', () => {
    history.current = loaded([], null)
    renderDialog(true)
    const region = screen.getByRole('region', { name: 'Verlauf' })
    expect(region.textContent).toBe('VerlaufNoch kein Eintrag.')
    expect(followUpInput().value).toBe('')
  })

  it('shows an alert when the history cannot be loaded and still saves', async () => {
    history.current = { data: undefined, isLoading: false, isError: true }
    renderDialog(true)
    expect(screen.getByRole('alert').textContent).toBe('Verlauf konnte nicht geladen werden.')
    expect((await submit()).follow_up_on).toBeUndefined()
  })

  it('prefills an overdue open follow-up, saves and leaves it to the server', async () => {
    history.current = loaded([entry], '2026-01-08')
    renderDialog(true)
    expect(followUpInput().value).toBe('08.01.2026')
    expect((await submit()).follow_up_on).toBeUndefined()
  })

  it('sends null when the open follow-up is removed', async () => {
    history.current = loaded([entry], '2026-01-08')
    renderDialog(true)
    fireEvent.click(screen.getByRole('button', { name: 'Entfernen' }))
    expect(followUpInput().value).toBe('')
    expect((await submit()).follow_up_on).toBeNull()
  })

  it('sends a changed follow-up', async () => {
    history.current = loaded([entry], '2026-01-08')
    renderDialog(true)
    fireEvent.click(screen.getByRole('button', { name: 'Morgen' }))
    expect((await submit()).follow_up_on).toBe(followUpInDays(1))
  })
})
