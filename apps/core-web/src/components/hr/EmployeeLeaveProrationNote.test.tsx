import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import { registerGermanUiForTests } from '@/test/german-ui'
import { EmployeeLeaveProrationNote, getLeaveProration } from './EmployeeLeaveProrationNote'

registerGermanUiForTests()
afterEach(cleanup)

const base = { leaveBalanceYear: 2026, entitledLeaveMinutes: 3850, avgMinutes: 462 }

describe('getLeaveProration', () => {
  it('prorates by full months from the hire month in the balance year', () => {
    expect(getLeaveProration({ ...base, hiredOn: '2026-09-01' })).toMatchObject({ kind: 'partial', months: 4, year: 2026 })
  })

  it('reports a hire date in a later year as not yet started', () => {
    expect(getLeaveProration({ ...base, hiredOn: '2027-01-04' })).toEqual({ kind: 'future', hiredOn: '2027-01-04' })
  })

  it('has nothing to explain without hire date, for earlier hires or a January hire', () => {
    expect(getLeaveProration({ ...base, hiredOn: null })).toBeNull()
    expect(getLeaveProration({ ...base, hiredOn: '2024-05-10' })).toBeNull()
    expect(getLeaveProration({ ...base, hiredOn: '2026-01-15' })).toBeNull()
  })
})

describe('EmployeeLeaveProrationNote', () => {
  it('explains the pro rata allowance with months, start date and days', () => {
    render(<EmployeeLeaveProrationNote {...base} hiredOn='2026-09-01' />)
    expect(screen.getByTestId('employee-leave-proration')).toHaveTextContent(
      'Anteilig 2026: 4 von 12 Monaten (ab 01.09.2026) = 8,3 Tage',
    )
  })

  it('names the start of the entitlement for a future hire', () => {
    render(<EmployeeLeaveProrationNote {...base} entitledLeaveMinutes={0} hiredOn='2027-01-04' />)
    expect(screen.getByTestId('employee-leave-proration')).toHaveTextContent('Anspruch beginnt am 04.01.2027')
  })

  it('renders nothing when the full allowance applies', () => {
    render(<EmployeeLeaveProrationNote {...base} hiredOn='2024-05-10' />)
    expect(screen.queryByTestId('employee-leave-proration')).not.toBeInTheDocument()
  })
})
