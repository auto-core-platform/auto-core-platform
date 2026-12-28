import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { FollowUpDialog } from './FollowUpDialog'
import { deVehicles } from '@/test/de-vehicles'
import { todayInputValue } from '@/lib/date-utils'
import { accessForRole } from '@/access/test-access'
import { followUpInDays } from '@/components/vehicles/pickerl-follow-up'

const mocks = vi.hoisted(() => ({
  mutateAsync: vi.fn(),
  history: { data: { data: [] as unknown[] }, isLoading: false, isError: false },
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
}))

vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole('SALES') }))
vi.mock('sonner', () => ({ toast: { success: mocks.toastSuccess, error: mocks.toastError } }))
vi.mock('@/api/follow-up', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/follow-up')>()),
  useFollowUpHistory: () => mocks.history,
  useRecordFollowUp: () => ({ mutateAsync: mocks.mutateAsync, isPending: false }),
}))

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  mocks.history = { data: { data: [] }, isLoading: false, isError: false }
})

const renderDialog = (onOpenChange = vi.fn()) =>
  render(
    <FollowUpDialog subjectType="GEWAEHRLEISTUNG_SALE" subjectId="sale-1" caseLabel="W-1" open onOpenChange={onOpenChange} />,
  )

const chooseOutcome = async (label: string) => {
  fireEvent.click(screen.getByRole('combobox', { name: deVehicles.followUp.outcome }))
  fireEvent.click(await screen.findByRole('option', { name: label }))
}

describe('FollowUpDialog', () => {
  it('names the missing result, focuses it and saves nothing; shows the empty history', () => {
    renderDialog()
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))
    expect(screen.getByRole('alert')).toHaveTextContent(deVehicles.followUp.outcomeRequired)
    expect(screen.getByRole('combobox', { name: deVehicles.followUp.outcome })).toHaveFocus()
    expect(mocks.mutateAsync).not.toHaveBeenCalled()
    expect(screen.getByText(deVehicles.followUp.history.empty)).toBeInTheDocument()
  })

  it('saves result, note and resubmission day and closes with a confirmation', async () => {
    mocks.mutateAsync.mockResolvedValue({})
    const onOpenChange = vi.fn()
    renderDialog(onOpenChange)
    await chooseOutcome(deVehicles.followUp.outcomes.NO_ANSWER)
    fireEvent.change(screen.getByLabelText(deVehicles.followUp.note), { target: { value: '  Rückruf morgen  ' } })
    const day = `${todayInputValue().slice(0, 4)}-12-31`
    fireEvent.change(screen.getByLabelText(deVehicles.followUp.followUpOn), { target: { value: day < todayInputValue() ? todayInputValue() : day } })
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))

    await waitFor(() =>
      expect(mocks.mutateAsync).toHaveBeenCalledWith({
        subject_type: 'GEWAEHRLEISTUNG_SALE',
        subject_id: 'sale-1',
        outcome: 'NO_ANSWER',
        note: 'Rückruf morgen',
        follow_up_on: day < todayInputValue() ? todayInputValue() : day,
      }),
    )
    expect(mocks.toastSuccess).toHaveBeenCalledWith(deVehicles.followUp.saveSuccess)
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it('keeps the dialog open and shows an error when saving fails', async () => {
    mocks.mutateAsync.mockRejectedValue(new Error('x'))
    const onOpenChange = vi.fn()
    renderDialog(onOpenChange)
    await chooseOutcome(deVehicles.followUp.outcomes.REACHED)
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))
    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith(deVehicles.followUp.saveError))
    expect(onOpenChange).not.toHaveBeenCalledWith(false)
  })

  it('rejects a resubmission day in the past', async () => {
    renderDialog()
    await chooseOutcome(deVehicles.followUp.outcomes.REACHED)
    fireEvent.change(screen.getByLabelText(deVehicles.followUp.followUpOn), { target: { value: '2000-01-01' } })
    expect(screen.getByRole('alert')).toHaveTextContent(deVehicles.followUp.followUpOnPast)
    // The date field's own validity blocks the submit, so nothing is sent.
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))
    expect(mocks.mutateAsync).not.toHaveBeenCalled()
  })

  it('lists earlier entries with who and when', () => {
    mocks.history = {
      data: {
        data: [
          {
            id: 'e1',
            outcome: 'DECLINED',
            status: 'DONE',
            note: 'Kein Bedarf',
            follow_up_on: null,
            actor_name: 'Eva Berger',
            created_at: '2026-12-08T09:00:00.000Z',
            is_current: true,
          },
        ],
      },
      isLoading: false,
      isError: false,
    }
    renderDialog()
    expect(screen.getByText(deVehicles.followUp.outcomes.DECLINED, { selector: 'p' })).toBeInTheDocument()
    expect(screen.getByText(/Eva Berger/)).toBeInTheDocument()
    expect(screen.getByText('Kein Bedarf')).toBeInTheDocument()
  })
})

describe('FollowUpDialog phone consent (AUT-3688)', () => {
  const renderWith = (allowed: boolean) =>
    render(
      <FollowUpDialog
        subjectType="GEWAEHRLEISTUNG_SALE"
        subjectId="sale-1"
        caseLabel="W-1"
        open
        onOpenChange={vi.fn()}
        phoneConsentAllowed={allowed}
      />,
    )
  const grantBox = () => screen.queryByRole('checkbox', { name: deVehicles.pickerlDue.contactDialog.grantConsent })
  const revokeBox = () => screen.queryByRole('checkbox', { name: deVehicles.pickerlDue.contactDialog.revokeConsent })

  it('records the consent with the wording shown, like the Pickerl dialog', async () => {
    mocks.mutateAsync.mockResolvedValue({})
    renderWith(false)
    expect(revokeBox()).not.toBeInTheDocument()
    await chooseOutcome(deVehicles.followUp.outcomes.REACHED)
    fireEvent.click(grantBox()!)
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))
    await waitFor(() =>
      expect(mocks.mutateAsync).toHaveBeenCalledWith(
        expect.objectContaining({
          grant_phone_consent: true,
          phone_consent_text_version: 'pickerl-phone-v1',
          phone_consent_text_snapshot: deVehicles.pickerlDue.contactDialog.grantConsentWording,
          phone_consent_text_language: 'de',
        }),
      ),
    )
  })

  it('records a withdrawal', async () => {
    mocks.mutateAsync.mockResolvedValue({})
    renderWith(true)
    expect(grantBox()).not.toBeInTheDocument()
    await chooseOutcome(deVehicles.followUp.outcomes.REACHED)
    fireEvent.click(revokeBox()!)
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))
    await waitFor(() =>
      expect(mocks.mutateAsync).toHaveBeenCalledWith(expect.objectContaining({ revoke_phone_consent: true })),
    )
  })
})

/** The date field shows `TT.MM.JJJJ`. */
const formatted = (iso: string) => iso.split('-').reverse().join('.')

describe('FollowUpDialog quick picks (AUT-3672)', () => {
  it('sets tomorrow or in one week like the Pickerl dialog and clears the day', () => {
    renderDialog()
    const field = screen.getByLabelText(deVehicles.followUp.followUpOn)
    const contact = deVehicles.pickerlDue.contactDialog
    expect(screen.queryByRole('button', { name: contact.followUpClear })).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: contact.followUpTomorrow }))
    expect(field).toHaveValue(formatted(followUpInDays(1)))
    fireEvent.click(screen.getByRole('button', { name: contact.followUpWeek }))
    expect(field).toHaveValue(formatted(followUpInDays(7)))

    fireEvent.click(screen.getByRole('button', { name: contact.followUpClear }))
    expect(field).toHaveValue('')
  })
})
