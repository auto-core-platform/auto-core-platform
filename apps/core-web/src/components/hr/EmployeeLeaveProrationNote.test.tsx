import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import enHr from '../../../../../locales/en/hr.json'
import { i18n } from '@/lib/i18n'
import { registerGermanUiForTests } from '@/test/german-ui'
import { EmployeeLeaveProrationNote, getLeaveProration } from './EmployeeLeaveProrationNote'

registerGermanUiForTests()
afterEach(cleanup)

const base = { leaveBalanceYear: 2026, leaveEntitlementMonths: 12, annualLeaveMinutes: 11550, avgMinutes: 462 }

describe('getLeaveProration', () => {
  it('takes the months of the hire year from the server', () => {
    expect(getLeaveProration({ ...base, leaveEntitlementMonths: 4, hiredOn: '2026-09-01' })).toMatchObject({ kind: 'partial', months: 4, year: 2026 })
  })

  it('reports a hire date in a later year as not yet started', () => {
    expect(getLeaveProration({ ...base, hiredOn: '2027-01-04' })).toEqual({ kind: 'future', hiredOn: '2027-01-04' })
  })

  it('names the full allowance of the hire year and a DE hire without entitlement', () => {
    expect(getLeaveProration({ ...base, hiredOn: '2026-03-01' })).toEqual({ kind: 'full', hiredOn: '2026-03-01', year: 2026 })
    expect(getLeaveProration({ ...base, leaveEntitlementMonths: 0, hiredOn: '2026-12-02' })).toMatchObject({ kind: 'partial', months: 0 })
  })

  it.each([null, '2024-05-10'])('has nothing to explain for hire date %s', (hiredOn) => {
    expect(getLeaveProration({ ...base, hiredOn })).toBeNull()
  })
})

describe('EmployeeLeaveProrationNote', () => {
  it('explains the pro rata allowance with months, start date and days', () => {
    render(<EmployeeLeaveProrationNote {...base} leaveEntitlementMonths={4} hiredOn='2026-09-01' />)
    expect(screen.getByTestId('employee-leave-proration')).toHaveTextContent(
      'Anteilig 2026: 4 von 12 Monaten (ab 01.09.2026) = 8,3 Tage',
    )
  })

  it('shows the share of the annual allowance after a schedule change', () => {
    render(<EmployeeLeaveProrationNote {...base} annualLeaveMinutes={5647} avgMinutes={240} leaveEntitlementMonths={6} hiredOn='2026-07-01' />)
    expect(screen.getByTestId('employee-leave-proration')).toHaveTextContent(
      'Anteilig 2026: 6 von 12 Monaten (ab 01.07.2026) = 11,8 Tage',
    )
  })

  it('names the start of the entitlement for a future hire', () => {
    render(<EmployeeLeaveProrationNote {...base} hiredOn='2027-01-04' />)
    expect(screen.getByTestId('employee-leave-proration')).toHaveTextContent('Anspruch beginnt am 04.01.2027')
  })

  it('explains the full allowance in the hire year in one sentence', () => {
    render(<EmployeeLeaveProrationNote {...base} hiredOn='2026-03-01' />)
    expect(screen.getByTestId('employee-leave-proration')).toHaveTextContent('Voller Anspruch 2026 (Eintritt 01.03.2026)')
  })

  it('renders nothing when the full allowance applies', () => {
    render(<EmployeeLeaveProrationNote {...base} hiredOn='2024-05-10' />)
    expect(screen.queryByTestId('employee-leave-proration')).not.toBeInTheDocument()
  })
})

describe('EmployeeLeaveProrationNote in English', () => {
  beforeEach(async () => {
    i18n.addResourceBundle('en', 'hr', enHr, true, true)
    await i18n.changeLanguage('en')
  })

  it('shows the hire date in the English format', () => {
    render(<EmployeeLeaveProrationNote {...base} hiredOn='2027-01-04' />)
    expect(screen.getByTestId('employee-leave-proration')).toHaveTextContent('Entitlement starts on 04/01/2027')
  })
})
