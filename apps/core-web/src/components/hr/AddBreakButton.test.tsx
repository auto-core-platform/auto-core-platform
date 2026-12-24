import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import deHr from '../../../../../locales/de/hr.json'
import { accessForRole } from '@/access/test-access'
import { i18n } from '@/lib/i18n'
import { useMountedPageActions } from '@/features/actions/use-current-record-actions'
import { registerGermanUiForTests } from '@/test/german-ui'
import { AddBreakButton } from './AddBreakButton'
import { AttendanceDaySummary } from './AttendanceDaySummary'

registerGermanUiForTests()

const mocks = vi.hoisted(() => ({ useAccess: vi.fn() }))
vi.mock('@/access/use-access', () => ({ useAccess: mocks.useAccess }))

const summary = { workMinutes: 540, pauseMinutes: 0, doctorMinutes: 0, runningSince: null, breakMissing: true, leaveDayPart: null, leaveConflict: false }

describe('AUT-3006 "Pause nachtragen"', () => {
  beforeEach(() => mocks.useAccess.mockReturnValue(accessForRole('OWNER')))
  afterEach(() => cleanup())

  const onAddBreak = vi.fn()
  const renderSummary = (breakMissing = true) => render(
    <AttendanceDaySummary summary={{ ...summary, breakMissing }} timezone='Europe/Vienna' t={i18n.getFixedT('de', 'hr')} breakAction={<AddBreakButton onAddBreak={onAddBreak} />} />,
  )
  const paletteAction = () => renderHook(() => useMountedPageActions()).result.current.find((item) => item.id === 'hrAttendance.addBreak')

  it('runs the same action from the button and from Cmd+K', () => {
    onAddBreak.mockClear()
    renderSummary()

    fireEvent.click(screen.getByRole('button', { name: deHr.clock.summary.addBreak }))
    const action = paletteAction()
    expect(action?.label).toBe(deHr.clock.summary.addBreak)
    act(() => action?.onSelect())

    expect(onAddBreak).toHaveBeenCalledTimes(2)
  })

  it('offers neither while no break is missing', () => {
    renderSummary(false)

    expect(screen.queryByRole('button', { name: deHr.clock.summary.addBreak })).not.toBeInTheDocument()
    expect(paletteAction()).toBeUndefined()
  })

  it('offers neither without the punch permission', () => {
    mocks.useAccess.mockReturnValue(accessForRole('SALES'))
    renderSummary()

    expect(screen.queryByRole('button', { name: deHr.clock.summary.addBreak })).not.toBeInTheDocument()
    expect(paletteAction()).toBeUndefined()
  })
})
