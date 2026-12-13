import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import type { components } from '@/api/generated/openapi'
import { registerGermanUiForTests } from '@/test/german-ui'
import { MechanicAwayAlert } from './MechanicAwayAlert'

registerGermanUiForTests()

type PlannerEmployeeAway = components['schemas']['PlannerEmployeeAwayDto']

const awayRecord: PlannerEmployeeAway = {
  employeeId: 'employee-1',
  name: 'Alex Mechanic',
  startOn: '2026-08-24',
  endOn: '2026-08-25',
  leaveId: 'leave-1',
}

afterEach(() => {
  cleanup()
})

describe('MechanicAwayAlert', () => {
  it.each([undefined, null])('renders nothing without an away record', (employeeAway) => {
    render(<MechanicAwayAlert employeeAway={employeeAway} />)

    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('renders the mechanic name from the away record', () => {
    render(<MechanicAwayAlert employeeAway={awayRecord} />)

    expect(screen.getByRole('alert')).toHaveTextContent('Alex Mechanic')
  })

  it('renders the optional mechanic name when provided', () => {
    render(<MechanicAwayAlert employeeAway={awayRecord} mechanicName='Alex' />)

    expect(screen.getByRole('alert')).toHaveTextContent('Alex')
  })

  it('falls back to the away record name when mechanicName is null', () => {
    render(<MechanicAwayAlert employeeAway={awayRecord} mechanicName={null} />)

    expect(screen.getByRole('alert')).toHaveTextContent('Alex Mechanic')
  })

  it('renders the inclusive away date range', () => {
    render(<MechanicAwayAlert employeeAway={awayRecord} />)

    expect(screen.getByRole('alert')).toHaveTextContent('24.08.2026')
    expect(screen.getByRole('alert')).toHaveTextContent('25.08.2026')
    expect(screen.getByRole('alert')).toHaveTextContent('einschließlich')
  })

  it('uses the shared warning alert styling', () => {
    render(<MechanicAwayAlert employeeAway={awayRecord} />)

    expect(screen.getByRole('alert')).toHaveClass('border-warning/30', 'bg-warning/10', 'text-warning')
  })

  it('explains that leave is advisory and bay booking remains allowed', () => {
    render(<MechanicAwayAlert employeeAway={awayRecord} />)

    expect(screen.getByRole('alert')).toHaveTextContent('nur informativ')
    expect(screen.getByRole('alert')).toHaveTextContent('Arbeitsplätze können weiter gebucht werden')
  })
})
