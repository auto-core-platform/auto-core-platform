import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import { deVehicles } from '@/test/de-vehicles'
import { RecordPickerlContactDialog } from './RecordPickerlContactDialog'

const { mutateAsync, role } = vi.hoisted(() => ({
  mutateAsync: vi.fn(),
  role: { current: 'ADMIN' as 'ADMIN' | 'DEMO' },
}))

vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(role.current) }))
vi.mock('@/api/vehicles', () => ({
  useRecordPickerlContact: () => ({ mutateAsync, isPending: false }),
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
