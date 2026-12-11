import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import * as noticeApi from '@/api/workshop-reschedule-notice'
import { PlannerRescheduleNoticeDialog } from './PlannerRescheduleNoticeDialog'

vi.mock('@/api/workshop-reschedule-notice')
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }))

const target = { orderId: 'order-1', orderNumber: 'WO-2026-0010', customerName: 'Susi Sorglos' }

function renderDialog(onClose = vi.fn()) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <PlannerRescheduleNoticeDialog target={target} onClose={onClose} />
    </QueryClientProvider>,
  )
  return onClose
}

describe('PlannerRescheduleNoticeDialog (AUT-2078)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(noticeApi.recordWorkshopRescheduleNotice).mockResolvedValue()
  })
  afterEach(cleanup)

  it('names the order and customer and offers email, phone and not needed', () => {
    renderDialog()

    expect(screen.getByText(/WO-2026-0010/)).toBeInTheDocument()
    expect(screen.getByText(/Susi Sorglos/)).toBeInTheDocument()
    expect(screen.getByTestId('planner-reschedule-notice-EMAIL')).toBeVisible()
    expect(screen.getByTestId('planner-reschedule-notice-PHONE')).toBeVisible()
    expect(screen.getByTestId('planner-reschedule-notice-NOT_NEEDED')).toBeVisible()
  })

  it.each(['EMAIL', 'PHONE', 'NOT_NEEDED'] as const)('records %s and closes', async (decision) => {
    const onClose = renderDialog()

    fireEvent.click(screen.getByTestId(`planner-reschedule-notice-${decision}`))

    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(noticeApi.recordWorkshopRescheduleNotice).toHaveBeenCalledWith('order-1', decision)
    expect(toast.success).toHaveBeenCalled()
  })

  it('stays open and shows the error when the notice is refused', async () => {
    vi.mocked(noticeApi.recordWorkshopRescheduleNotice).mockRejectedValue(
      Object.assign(new Error('refused'), { data: { code: 'RESCHEDULE_NOTICE_CONTACT_CONSENT_BLOCKED' } }),
    )
    const onClose = renderDialog()

    fireEvent.click(screen.getByTestId('planner-reschedule-notice-EMAIL'))

    expect(await screen.findByTestId('planner-reschedule-notice-error')).toHaveTextContent(/Kontakterlaubnis|contact permission/)
    expect(onClose).not.toHaveBeenCalled()
  })

  it('closes quietly when the customer was already informed elsewhere', async () => {
    vi.mocked(noticeApi.recordWorkshopRescheduleNotice).mockRejectedValue(
      Object.assign(new Error('not pending'), { data: { code: 'RESCHEDULE_NOTICE_NOT_PENDING' } }),
    )
    const onClose = renderDialog()

    fireEvent.click(screen.getByTestId('planner-reschedule-notice-PHONE'))

    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(screen.queryByTestId('planner-reschedule-notice-error')).toBeNull()
  })

  it('keeps the case open when the advisor chooses later', () => {
    const onClose = renderDialog()

    fireEvent.click(screen.getByRole('button', { name: /Später|Later/ }))

    expect(onClose).toHaveBeenCalled()
    expect(noticeApi.recordWorkshopRescheduleNotice).not.toHaveBeenCalled()
  })
})
