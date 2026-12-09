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
