import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import deHr from '../../../../../locales/de/hr.json'
import { registerGermanUiForTests } from '@/test/german-ui'
import { WorkScheduleLeavePreview } from './WorkScheduleLeavePreview'

registerGermanUiForTests()

const previewMock = vi.hoisted(() => vi.fn())
vi.mock('@/api/hr', () => ({ useWorkScheduleLeavePreview: previewMock }))

const days = [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
  weekday,
  isWorking: weekday <= 5,
  startTime: weekday <= 5 ? '08:00' : null,
  endTime: weekday <= 5 ? '12:00' : null,
  breakMinutes: 0,
}))
const props = { employeeId: 'employee-1', effectiveFrom: '2026-09-01', siteId: 'site-1', days }

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('WorkScheduleLeavePreview', () => {
  it('WHEN 5 x 8.5 h becomes 5 x 4 h THEN the preview shows the same days before and after', () => {
    previewMock.mockReturnValue({
      isError: false,
      data: {
        applies: true,
        blocked: false,
        remainingBeforeMinutes: 12000,
        remainingAfterMinutes: 5647,
        averageBeforeMinutes: 510,
        averageAfterMinutes: 240,
      },
    })
    render(<WorkScheduleLeavePreview {...props} />)

    expect(screen.getByText('Resturlaub bisher 23,5 Tage, neu 23,5 Tage')).toBeInTheDocument()
    // The rule text sits behind the info hint, not in the OK state.
    expect(screen.queryByText(deHr.workSchedule.leavePreview.rule)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: deHr.workSchedule.leavePreview.ruleLabel })).toBeInTheDocument()
  })

  it('WHEN a future version changes the weekly hours THEN only the blocked note is shown', () => {
    previewMock.mockReturnValue({
      isError: false,
      data: {
        applies: false,
        blocked: true,
        remainingBeforeMinutes: 12000,
        remainingAfterMinutes: 12000,
        averageBeforeMinutes: 510,
        averageAfterMinutes: 240,
      },
    })
    render(<WorkScheduleLeavePreview {...props} />)

    expect(screen.getByRole('alert')).toHaveTextContent(deHr.workSchedule.leavePreview.blocked)
    expect(screen.queryByText(/Resturlaub bisher/)).not.toBeInTheDocument()
  })

  it('WHEN a planned version would not fit its neighbours THEN the preview names that refusal', () => {
    previewMock.mockReturnValue({
      isError: false,
      data: {
        applies: false,
        blocked: false,
        neighbourConflict: true,
        remainingBeforeMinutes: 12000,
        remainingAfterMinutes: 12000,
        averageBeforeMinutes: 510,
        averageAfterMinutes: 240,
      },
    })
    render(<WorkScheduleLeavePreview {...props} scheduleId='schedule-1' />)

    expect(screen.getByRole('alert')).toHaveTextContent(deHr.workSchedule.leavePreview.neighbourConflict)
    expect(previewMock).toHaveBeenCalledWith('employee-1', expect.anything(), 'schedule-1')
  })

  it('WHEN the preview fails THEN a short unavailable note is shown', () => {
    previewMock.mockReturnValue({ isError: true, data: undefined })
    render(<WorkScheduleLeavePreview {...props} />)
    expect(screen.getByText(deHr.workSchedule.leavePreview.failed)).toBeInTheDocument()
  })

  it('WHEN the new version is incomplete THEN nothing is shown', () => {
    previewMock.mockReturnValue({ isError: false, data: undefined })
    const { container } = render(<WorkScheduleLeavePreview {...props} effectiveFrom='' />)
    expect(container).toBeEmptyDOMElement()
    expect(previewMock).toHaveBeenCalledWith('employee-1', null, undefined)
  })

  it('WHEN the preview is loading THEN a loading note is shown', () => {
    previewMock.mockReturnValue({ isError: false, data: undefined })
    render(<WorkScheduleLeavePreview {...props} />)
    expect(screen.getByText(deHr.workSchedule.leavePreview.loading)).toBeInTheDocument()
  })
})
