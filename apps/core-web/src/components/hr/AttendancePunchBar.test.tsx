import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { components } from '@/api/generated/openapi'
import { StatusBadge } from '@/components/status/StatusBadge'
import { formatStatusLabel } from '@/lib/i18n/enum-labels'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Skeleton } from '@/components/ui/skeleton'
import deHr from '../../../../../locales/de/hr.json'
import { registerGermanUiForTests } from '@/test/german-ui'
import { AttendancePunchBar } from './AttendancePunchBar'

registerGermanUiForTests()

type AttendanceState = components['schemas']['AttendanceState']

const actionLabels = [
  deHr.punchBar.clockIn,
  deHr.punchBar.pause,
  deHr.punchBar.doctor,
  deHr.punchBar.clockOut,
]

afterEach(() => {
  cleanup()
})

function renderPunchBar(state: AttendanceState, pending = false, size: 'default' | 'compact' = 'default') {
  const onPunch = vi.fn()

  const renderResult = render(
    <AttendancePunchBar
      state={state}
      pending={pending}
      size={size}
      onPunch={onPunch}
    />,
  )

  return { container: renderResult.container, onPunch }
}

function getActionButton(label: string) {
  return screen.getByRole('button', { name: label })
}

describe('AttendancePunchBar', () => {
  it('enables only Come to work while clocked out', () => {
    renderPunchBar('CLOCKED_OUT')

    expect(getActionButton(deHr.punchBar.clockIn)).toBeEnabled()
    actionLabels.slice(1).forEach((label) => {
      expect(getActionButton(label)).toBeDisabled()
    })
  })

  it('enables Pause, Doctor, and Go home while clocked in', () => {
    renderPunchBar('CLOCKED_IN', false)

    expect(getActionButton(deHr.punchBar.clockIn)).toBeDisabled()
    expect(getActionButton(deHr.punchBar.pause)).toBeEnabled()
    expect(getActionButton(deHr.punchBar.doctor)).toBeEnabled()
    expect(getActionButton(deHr.punchBar.clockOut)).toBeEnabled()
  })

  it('enables the resume button and Go home while paused', () => {
    renderPunchBar('PAUSED', false)

    expect(getActionButton(deHr.punchBar.resumeFromPause)).toBeEnabled()
    expect(getActionButton(deHr.punchBar.pause)).toBeDisabled()
    expect(getActionButton(deHr.punchBar.doctor)).toBeDisabled()
    expect(getActionButton(deHr.punchBar.clockOut)).toBeEnabled()
  })

  it.each([
    ['PAUSED', deHr.punchBar.resumeFromPause],
    ['AT_DOCTOR', deHr.punchBar.resumeFromDoctor],
  ] as const)('labels the return button "%s" as "%s", primary, without Kommen (AUT-1386)', (state, label) => {
    renderPunchBar(state)

    const resume = getActionButton(label)
    expect(resume).toBeEnabled()
    expect(resume).toHaveClass('bg-primary')
    expect(screen.queryByRole('button', { name: deHr.punchBar.clockIn })).toBeNull()
  })

  it('highlights Kommen as primary when clocked out and keeps others outline (AUT-1386)', () => {
    renderPunchBar('CLOCKED_OUT')

    expect(getActionButton(deHr.punchBar.clockIn)).toHaveClass('bg-primary')
    expect(getActionButton(deHr.punchBar.clockOut)).not.toHaveClass('bg-primary')
  })

  it('enables the back-from-doctor button and Go home while at the doctor', () => {
    renderPunchBar('AT_DOCTOR')

    expect(getActionButton(deHr.punchBar.resumeFromDoctor)).toBeEnabled()
    expect(getActionButton(deHr.punchBar.clockOut)).toBeEnabled()
    expect(getActionButton(deHr.punchBar.pause)).toBeDisabled()
    expect(getActionButton(deHr.punchBar.doctor)).toBeDisabled()
  })

  it('disables every action while a punch is pending', () => {
    renderPunchBar('CLOCKED_IN', true)

    actionLabels.forEach((label) => {
      expect(getActionButton(label)).toBeDisabled()
    })
  })

  it('renders compact controls with the current state badge', () => {
    const { container } = renderPunchBar('CLOCKED_IN', false, 'compact')
    const stateBadge = screen.getByText(formatStatusLabel('CLOCKED_IN'))

    expect(stateBadge).toHaveClass(
      'border-success/30',
      'bg-success/10',
      'text-success',
      'px-2',
      'py-0.5',
    )
    expect(container.firstElementChild).toHaveClass('gap-1')
    expect(getActionButton(deHr.punchBar.clockIn)).toHaveClass('h-8')
  })

  it('announces the state badge through a polite live region (AUT-1381)', () => {
    renderPunchBar('PAUSED')

    const region = screen.getByRole('status')
    expect(region).toHaveAttribute('aria-live', 'polite')
    expect(region).toHaveTextContent(formatStatusLabel('PAUSED'))
  })

  it('passes the selected attendance event type to onPunch', () => {
    const { onPunch } = renderPunchBar('CLOCKED_IN')

    fireEvent.click(getActionButton(deHr.punchBar.doctor))

    expect(onPunch).toHaveBeenCalledWith('DOCTOR')
  })
})

describe('StatusBadge attendance mappings', () => {
  it.each([
    ['CLOCKED_IN', 'border-success/30', 'bg-success/10', 'text-success'],
    ['CLOCKED_OUT', 'border-border', 'bg-muted', 'text-muted-foreground'],
    ['AT_DOCTOR', 'border-info/30', 'bg-info/10', 'text-info'],
    ['BOOKED', 'border-success/30', 'bg-success/10', 'text-success'],
  ] as const)('uses the shared colors for %s', (status, borderClass, backgroundClass, textClass) => {
    render(<StatusBadge status={status} />)

    expect(screen.getByText(formatStatusLabel(status))).toHaveClass(
      borderClass,
      backgroundClass,
      textClass,
    )
  })
})

describe('shared shadcn primitives', () => {
  it('composes an alert with its title and description', () => {
    render(
      <Alert>
        <AlertTitle>Attendance unavailable</AlertTitle>
        <AlertDescription>Try again shortly.</AlertDescription>
      </Alert>,
    )

    expect(screen.getByRole('alert')).toHaveTextContent('Attendance unavailableTry again shortly.')
  })

  it('renders a pulsing skeleton placeholder', () => {
    const { container } = render(<Skeleton className='h-4 w-20' />)

    expect(container.firstElementChild).toHaveClass('animate-pulse', 'h-4', 'w-20')
  })
})

describe('AttendancePunchBar booked leave (AUT-2685)', () => {
  it('disables Kommen and shows the reason under the bar while clocked out', () => {
    const onPunch = vi.fn()
    render(<AttendancePunchBar state='CLOCKED_OUT' clockInBlockedByLeave onPunch={onPunch} />)

    const clockIn = getActionButton(deHr.punchBar.clockIn)
    expect(clockIn).toBeDisabled()
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent(deHr.punchBar.clockInOnLeave)
    expect(clockIn).toHaveAttribute('aria-describedby', screen.getByTestId('disabled-reason').id)
    fireEvent.click(clockIn)
    expect(onPunch).not.toHaveBeenCalled()
  })

  it('keeps Kommen enabled without booked leave and Gehen enabled while clocked in', () => {
    const { rerender } = render(<AttendancePunchBar state='CLOCKED_OUT' onPunch={vi.fn()} />)
    expect(getActionButton(deHr.punchBar.clockIn)).toBeEnabled()
    expect(screen.queryByTestId('disabled-reason')).toBeNull()

    rerender(<AttendancePunchBar state='CLOCKED_IN' clockInBlockedByLeave onPunch={vi.fn()} />)
    expect(getActionButton(deHr.punchBar.clockOut)).toBeEnabled()
    expect(screen.queryByTestId('disabled-reason')).toBeNull()
  })
})

describe('AttendancePunchBar inactive employee (AUT-2998)', () => {
  it('disables Kommen with a visible reason but keeps Gehen enabled while clocked in', () => {
    const onPunch = vi.fn()
    const { rerender } = render(
      <AttendancePunchBar state='CLOCKED_OUT' clockInBlockedReason={deHr.punchBar.clockInInactive} onPunch={onPunch} />,
    )
    const clockIn = getActionButton(deHr.punchBar.clockIn)
    expect(clockIn).toBeDisabled()
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent(deHr.punchBar.clockInInactive)
    expect(clockIn).toHaveAttribute('aria-describedby', screen.getByTestId('disabled-reason').id)
    fireEvent.click(clockIn)
    expect(onPunch).not.toHaveBeenCalled()

    rerender(<AttendancePunchBar state='CLOCKED_IN' clockInBlockedReason={deHr.punchBar.clockInInactive} onPunch={onPunch} />)
    expect(getActionButton(deHr.punchBar.clockOut)).toBeEnabled()
    expect(screen.queryByTestId('disabled-reason')).toBeNull()
  })

  it('also blocks ending a pause and keeps Gehen enabled', () => {
    render(<AttendancePunchBar state='PAUSED' clockInBlockedReason={deHr.punchBar.clockInInactive} onPunch={vi.fn()} />)
    expect(getActionButton(deHr.punchBar.resumeFromPause)).toBeDisabled()
    expect(getActionButton(deHr.punchBar.clockOut)).toBeEnabled()
  })
})
