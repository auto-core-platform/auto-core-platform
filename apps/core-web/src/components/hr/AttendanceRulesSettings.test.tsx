import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import deHr from '../../../../../locales/de/hr.json'
import type { AttendanceRuleProfile } from '@/api/hr-attendance-rules'
import { registerGermanUiForTests } from '@/test/german-ui'
import { AttendanceRulesSettings } from './AttendanceRulesSettings'

registerGermanUiForTests()

const api = vi.hoisted(() => ({ rules: vi.fn(), mutateAsync: vi.fn() }))
vi.mock('@/api/hr-attendance-rules', () => ({
  useAttendanceRules: api.rules,
  useUpdateAttendanceRules: () => ({ mutateAsync: api.mutateAsync, isPending: false }),
}))
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }))

const adult: AttendanceRuleProfile = {
  dailyMaxMinutes: 720,
  weeklyMaxMinutes: 3600,
  averageMaxMinutes: 2880,
  averageWeeks: 17,
  restMinMinutes: 660,
  breakAfterMinutes: 360,
  breakMinMinutes: 30,
  longBreakAfterMinutes: null,
  longBreakMinMinutes: null,
}
const youth: AttendanceRuleProfile = { ...adult, dailyMaxMinutes: 480, breakAfterMinutes: 270 }
const rules = { country: 'AT', adult, youth, adultDefault: adult, youthDefault: youth, youthEmployees: [] }
const names = new Map([['e1', 'Anna Leiter']])

beforeEach(() => {
  api.rules.mockReturnValue({ data: rules, error: null })
  api.mutateAsync.mockReset().mockResolvedValue(rules)
})
afterEach(cleanup)

const field = (profile: 'adult' | 'youth', label: string) =>
  within(screen.getByTestId(`attendance-rules-${profile}`)).getByLabelText(label) as HTMLInputElement
const save = () => screen.getByRole('button', { name: deHr.clock.rules.save })

describe('AttendanceRulesSettings (AUT-3010)', () => {
  it('shows the presets of adults and youths in hours', () => {
    render(<AttendanceRulesSettings names={names} />)

    expect(field('adult', deHr.clock.rules.field.dailyMaxMinutes).value).toBe('12')
    expect(field('youth', deHr.clock.rules.field.breakAfterMinutes).value).toBe('4.5')
    expect(field('adult', deHr.clock.rules.field.longBreakMinMinutes).value).toBe('')
  })

  it('saves changed limits and youth dates, keeping an unchanged profile on the preset', async () => {
    render(<AttendanceRulesSettings names={names} />)

    fireEvent.change(field('adult', deHr.clock.rules.field.dailyMaxMinutes), { target: { value: '9,5' } })
    fireEvent.change(screen.getByLabelText('Anna Leiter'), { target: { value: '01.05.2027' } })
    fireEvent.click(save())

    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(deHr.clock.rules.saved))
    expect(api.mutateAsync).toHaveBeenCalledWith({
      adult: { ...adult, dailyMaxMinutes: 570 },
      youth: null,
      youthEmployees: [{ employeeId: 'e1', youthUntil: '2027-05-01' }],
    })
  })

  it('puts the presets back and saves them as "follow the country"', async () => {
    api.rules.mockReturnValue({ data: { ...rules, adult: { ...adult, dailyMaxMinutes: 600 } }, error: null })
    render(<AttendanceRulesSettings names={names} />)

    fireEvent.click(within(screen.getByTestId('attendance-rules-adult')).getByRole('button', { name: deHr.clock.rules.useDefaults }))
    fireEvent.click(save())

    await waitFor(() => expect(api.mutateAsync).toHaveBeenCalledWith({ adult: null, youth: null, youthEmployees: [] }))
  })

  it('disables saving with a visible reason for an invalid value', () => {
    render(<AttendanceRulesSettings names={names} />)

    fireEvent.change(field('adult', deHr.clock.rules.field.averageWeeks), { target: { value: '1,5' } })

    expect((save() as HTMLButtonElement).disabled).toBe(true)
    expect(screen.getByTestId('disabled-reason').textContent).toBe(deHr.clock.rules.invalid)
  })

  it('shows load and save errors', async () => {
    api.mutateAsync.mockRejectedValue(new Error('boom'))
    const { unmount } = render(<AttendanceRulesSettings names={names} />)
    fireEvent.click(save())
    await waitFor(() => expect(toast.error).toHaveBeenCalled())
    unmount()

    api.rules.mockReturnValue({ data: undefined, error: new Error('boom') })
    render(<AttendanceRulesSettings names={names} />)
    expect(screen.getByRole('alert').textContent).toContain(deHr.clock.rules.loadFailed)
  })
})
