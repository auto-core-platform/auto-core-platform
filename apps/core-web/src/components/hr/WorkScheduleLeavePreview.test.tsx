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
        remainingBeforeMinutes: 12000,
        remainingAfterMinutes: 5647,
        averageBeforeMinutes: 510,
        averageAfterMinutes: 240,
      },
    })
    render(<WorkScheduleLeavePreview {...props} />)

    expect(screen.getByText('Resturlaub bisher 23,5 Tage, neu 23,5 Tage')).toBeInTheDocument()
    expect(screen.getByText(deHr.workSchedule.leavePreview.rule)).toBeInTheDocument()
  })

  it('WHEN the version starts in the future THEN it says nothing is converted yet', () => {
    previewMock.mockReturnValue({
      isError: false,
      data: {
        applies: false,
        remainingBeforeMinutes: 12000,
        remainingAfterMinutes: 12000,
        averageBeforeMinutes: 510,
        averageAfterMinutes: 240,
      },
    })
    render(<WorkScheduleLeavePreview {...props} />)

    expect(screen.getByText('Resturlaub bisher 23,5 Tage, neu 23,5 Tage')).toBeInTheDocument()
    expect(screen.getByText(deHr.workSchedule.leavePreview.future)).toBeInTheDocument()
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
    expect(previewMock).toHaveBeenCalledWith('employee-1', null)
  })

  it('WHEN the preview is loading THEN a loading note is shown', () => {
    previewMock.mockReturnValue({ isError: false, data: undefined })
    render(<WorkScheduleLeavePreview {...props} />)
    expect(screen.getByText(deHr.workSchedule.leavePreview.loading)).toBeInTheDocument()
  })
})
