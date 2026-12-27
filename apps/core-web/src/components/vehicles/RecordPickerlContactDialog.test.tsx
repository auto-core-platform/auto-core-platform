import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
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
    const save = screen.getByRole('button', { name: 'Speichern' }) as HTMLButtonElement
    expect(save.disabled).toBe(true)
    fireEvent.click(screen.getByLabelText(GRANT_LABEL))
    expect(save.disabled).toBe(false)
    fireEvent.click(save)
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
    fireEvent.click(screen.getByRole('combobox', { name: 'Ergebnis' }))
    fireEvent.click(screen.getByRole('option', { name: outcome }))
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
    const closed = await save('Keine Antwort')
    await waitFor(() => expect(closed).toHaveBeenCalledWith(false, 'NO_ANSWER'))
  })

  it('stays open after a failed save', async () => {
    mutateAsync.mockRejectedValue(new Error('nope'))
    expect(await save('Termin vereinbart')).not.toHaveBeenCalled()
  })
})
