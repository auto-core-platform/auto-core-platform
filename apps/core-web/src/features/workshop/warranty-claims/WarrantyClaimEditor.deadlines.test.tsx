import { fireEvent, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { deWorkshop } from '@/test/de-workshop'
import { claimFixture, fetchMock, payloadOf, renderEditor, useEditorMocks } from './WarrantyClaimEditor.testUtils'

vi.mock('@/api/client', () => ({ fetchWithAuth: vi.fn() }))
vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn(), message: vi.fn(), loading: vi.fn(), dismiss: vi.fn() },
}))

const columns = deWorkshop.warrantyOverview.columns
const overdue = deWorkshop.warrantyOverview.overdue

describe('WarrantyClaimEditor deadlines (AUT-4231)', () => {
  useEditorMocks()

  it('saves both days after submission and clears one with null', async () => {
    renderEditor(claimFixture({ status: 'SUBMITTED_EXTERNALLY', followUpDate: '2999-01-01' }))

    fireEvent.change(screen.getByLabelText(columns.submitBy), { target: { value: '05.03.2031' } })
    fireEvent.change(screen.getByLabelText(columns.followUp), { target: { value: '' } })

    await waitFor(() => expect(fetchMock).toHaveBeenCalled(), { timeout: 3000 })
    expect(payloadOf(fetchMock.mock.calls[0]!)).toEqual({ submitByDate: '2031-03-05', followUpDate: null })
  })

  it('marks a passed follow-up day, and "submit by" only while the claim is a draft', () => {
    renderEditor(
      claimFixture({ status: 'SUBMITTED_EXTERNALLY', submitByDate: '2000-01-01', followUpDate: '2000-01-02' }),
    )
    expect(screen.getAllByText(overdue)).toHaveLength(1)
  })

  it('marks a draft that should have been submitted', () => {
    renderEditor(claimFixture({ status: 'DRAFT', submitByDate: '2000-01-01' }))
    expect(screen.getByText(overdue)).toBeInTheDocument()
  })

  it('locks both days once the claim is closed', () => {
    renderEditor(claimFixture({ status: 'CLOSED' }))
    expect(screen.getByLabelText(columns.submitBy)).toBeDisabled()
    expect(screen.getByLabelText(columns.followUp)).toBeDisabled()
  })
})
