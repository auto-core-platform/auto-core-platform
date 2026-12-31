import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { AbortOrderDialog } from './AbortOrderDialog'
import { OrderAbortNotice } from './OrderAbortNotice'
import { useWorkshopOrderAbort } from '../hooks/useWorkshopOrderAbort'

const mocks = vi.hoisted(() => ({
  mutateAsync: vi.fn(),
  preview: { data: undefined as unknown, isLoading: false, isError: false, refetch: vi.fn() },
  toastError: vi.fn(),
}))

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string, params?: { hours?: string }) => (params?.hours ? `${key} ${params.hours}` : key) }),
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: mocks.toastError } }))
vi.mock('@/api/workshop', () => ({
  useAbortWorkshopOrder: () => ({ mutateAsync: mocks.mutateAsync, isPending: false }),
  useWorkshopOrderCancelPreview: () => mocks.preview,
}))
vi.mock('@/api/locations', () => ({ useLocations: () => ({ data: [], isLoading: false }) }))
vi.mock('@/features/part-cancellations/use-on-order-wish', () => ({
  useOnOrderWish: () => ({ parts: [], wish: 'CANCEL', setWish: vi.fn(), send: vi.fn() }),
}))

function Harness() {
  const abort = useWorkshopOrderAbort('wo-1')
  return (
    <>
      <button type="button" onClick={abort.request}>open</button>
      <AbortOrderDialog abort={abort} />
    </>
  )
}

const openDialog = (preview: { trackedMinutes: number; suggestedHourlyRate: number | null; issuedParts?: unknown[] }) => {
  mocks.preview.data = { stagedParts: [], ...preview }
  render(<Harness />)
  fireEvent.click(screen.getByText('open'))
}
const confirmButton = () => screen.getByRole('button', { name: 'statusMenu.abort.confirm' })
const typeReason = (value: string) =>
  fireEvent.change(screen.getByRole('textbox', { name: 'statusMenu.abort.reason' }), { target: { value } })

describe('stop work dialog (AUT-3202)', () => {
  beforeEach(() => {
    mocks.preview.isLoading = false
    mocks.preview.isError = false
    mocks.mutateAsync.mockReset().mockResolvedValue({})
    mocks.toastError.mockReset()
  })

  it('asks for a reason and then for the billing before it can be confirmed', async () => {
    openDialog({ trackedMinutes: 90, suggestedHourlyRate: 90 })
    expect(confirmButton()).toBeDisabled()
    expect(screen.getByText('statusMenu.abort.needReason')).toBeInTheDocument()

    typeReason('Customer withdrew')
    expect(screen.getByText('statusMenu.abort.needCharge')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('radio', { name: 'statusMenu.abort.nothing' }))
    await act(async () => fireEvent.click(confirmButton()))

    expect(mocks.mutateAsync).toHaveBeenCalledWith({ id: 'wo-1', reason: 'Customer withdrew', charge: 'NOTHING', returnLocations: [] })
  })

  it('bills the clocked time with the offered rate', async () => {
    openDialog({ trackedMinutes: 95, suggestedHourlyRate: 90 })
    typeReason('Customer collects the car')
    fireEvent.click(screen.getByRole('radio', { name: 'statusMenu.abort.time 1:35' }))
    expect(screen.getByRole('textbox', { name: 'statusMenu.abort.rate' })).toHaveValue('90,00')

    await act(async () => fireEvent.click(confirmButton()))

    expect(mocks.mutateAsync).toHaveBeenCalledWith(
      expect.objectContaining({ charge: 'TIME', hourlyRate: 90, timeLineLabel: 'statusMenu.abort.timeLineLabel' }),
    )
  })

  it('requires a rate when none is offered', () => {
    openDialog({ trackedMinutes: 30, suggestedHourlyRate: null })
    typeReason('x')
    fireEvent.click(screen.getByRole('radio', { name: 'statusMenu.abort.time 0:30' }))

    expect(screen.getByText('statusMenu.abort.needRate')).toBeInTheDocument()
    expect(confirmButton()).toBeDisabled()
  })

  it('offers no time billing without clocked time', () => {
    openDialog({ trackedMinutes: 0, suggestedHourlyRate: null })

    expect(screen.getByRole('radio', { name: 'statusMenu.abort.noTime' })).toBeDisabled()
  })

  it.each([
    ['loading', { isLoading: true, isError: false }, 'statusMenu.dialog.loadingReason'],
    ['failed', { isLoading: false, isError: true }, 'statusMenu.dialog.loadErrorReason'],
  ])('cannot be confirmed while the preview is %s and does not claim that no time was clocked', (_name, state, reason) => {
    Object.assign(mocks.preview, state, { data: undefined })
    render(<Harness />)
    fireEvent.click(screen.getByText('open'))
    typeReason('x')
    fireEvent.click(screen.getByRole('radio', { name: 'statusMenu.abort.nothing' }))

    expect(confirmButton()).toBeDisabled()
    expect(screen.getByText(reason)).toBeInTheDocument()
    expect(screen.queryByRole('radio', { name: 'statusMenu.abort.noTime' })).not.toBeInTheDocument()
    expect(screen.getByRole('radio', { name: 'statusMenu.abort.timeUnknown' })).toBeDisabled()
  })

  it('does not list issued parts: stopping work does not return them (AUT-4826)', () => {
    const issued = { reservationId: 'res-1', itemNo: 'BP-1', description: 'Zündkerze', quantity: 2, resolvedLocation: null, issueSource: 'LEDGER' }
    openDialog({ trackedMinutes: 0, suggestedHourlyRate: null, issuedParts: [issued] })
    typeReason('x')
    fireEvent.click(screen.getByRole('radio', { name: 'statusMenu.abort.nothing' }))

    expect(screen.queryByText(/BP-1/)).not.toBeInTheDocument()
    expect(confirmButton()).toBeEnabled()
  })

  it('stays open and reports a refusal of the server', async () => {
    mocks.mutateAsync.mockRejectedValue(new Error('refused'))
    openDialog({ trackedMinutes: 0, suggestedHourlyRate: null })
    typeReason('x')
    fireEvent.click(screen.getByRole('radio', { name: 'statusMenu.abort.nothing' }))

    await act(async () => fireEvent.click(confirmButton()))

    expect(mocks.toastError).toHaveBeenCalled()
    expect(screen.getByRole('alertdialog')).toBeInTheDocument()
  })
})

describe('OrderAbortNotice (AUT-3202)', () => {
  const stopped = { aborted_at: '2026-01-01T00:00:00Z', abort_reason: 'Customer withdrew' }

  it('names the reason of a stopped order and hides once work reopened it', () => {
    const { rerender } = render(<OrderAbortNotice order={{ ...stopped, status: 'CANCELLED' }} />)
    expect(screen.getByText('Customer withdrew')).toBeInTheDocument()

    rerender(<OrderAbortNotice order={{ ...stopped, status: 'IN_PROGRESS' }} />)
    expect(screen.queryByTestId('order-abort-notice')).not.toBeInTheDocument()
  })
})
