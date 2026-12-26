import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { Employee, EmployeeRole } from '@/api/employees'
import { useEmployeeProductivity } from '@/api/employees'
import deHr from '../../../../../locales/de/hr.json'
import enHr from '../../../../../locales/en/hr.json'
import { registerGermanUiForTests } from '@/test/german-ui'
import { buildMasterPatch, masterDraftFromEmployee } from './employee-detail-drafts'
import { EmployeeMasterDataSection } from './EmployeeMasterDataSection'
import { EmployeeProductivitySection } from './EmployeeProductivitySection'
import { defaultFormState, validateAndBuildCreatePayload } from './useEmployeeTableActions'

registerGermanUiForTests()

vi.mock('@/api/employees', () => ({
  useEmployeeProductivity: vi.fn(),
  useSetEmployeeProductivity: vi.fn(),
}))

afterEach(cleanup)

const employee = (role: EmployeeRole, plannable: boolean) =>
  ({
    id: 'e1',
    name: 'Lena',
    role,
    plannable,
    isActive: true,
    sortOrder: 0,
    hiredOn: null,
    motherLanguageCode: null,
    userId: null,
  }) as Employee

function renderMaster(value: Employee) {
  const onSave = vi.fn().mockResolvedValue(true)
  render(
    <EmployeeMasterDataSection
      employee={value}
      canEdit
      canEditHiredOn={false}
      saving={false}
      accounts={{ members: [], labels: new Map(), linked: new Map(), isLoading: false, isError: false, canRead: false }}
      accountError={null}
      onDirtyChange={vi.fn()}
      onSave={onSave}
    />,
  )
  return onSave
}

describe('plannable setting (AUT-3066)', () => {
  it('is off for an apprentice and saved once switched on', () => {
    const value = employee('APPRENTICE', false)
    const onSave = renderMaster(value)
    const box = screen.getByRole('checkbox', { name: deHr.employees.plannable.label })

    expect(box).not.toBeChecked()
    fireEvent.click(box)
    fireEvent.click(screen.getByRole('button', { name: deHr.employees.detailSheet.saveMaster }))

    expect(buildMasterPatch(onSave.mock.calls[0][0], value)).toEqual({ plannable: true })
  })

  it('sends a setting that differs from the new role default', () => {
    const value = employee('MECHANIC', true)
    const draft = { ...masterDraftFromEmployee(value), role: 'APPRENTICE' as const, plannable: true }

    expect(buildMasterPatch(draft, value)).toEqual({ role: 'APPRENTICE', plannable: true })
  })

  it('leaves the role default to the server on create and sends an explicit choice', () => {
    const form = { ...defaultFormState, name: 'Lena', role: 'APPRENTICE' as const }

    expect(validateAndBuildCreatePayload(form, false)).not.toHaveProperty('plannable')
    expect(validateAndBuildCreatePayload({ ...form, plannable: true }, false)).toMatchObject({ plannable: true })
  })

  it('has both languages for every text', () => {
    expect(Object.keys(enHr.employees.plannable)).toEqual(Object.keys(deHr.employees.plannable))
  })

  it.each([
    [true, 0, true],
    [true, 50, false],
    [false, 0, false],
  ])('plannable %s with %i %% share warns: %s', (plannable, currentPercent, warns) => {
    vi.mocked(useEmployeeProductivity).mockReturnValue({
      isLoading: false,
      data: { currentPercent, entries: [] },
    } as unknown as ReturnType<typeof useEmployeeProductivity>)

    render(<EmployeeProductivitySection employeeId='e1' plannable={plannable} canEdit={false} onDirtyChange={vi.fn()} />)

    expect(screen.queryByText(deHr.employees.plannable.noCapacity) !== null).toBe(warns)
  })
})
