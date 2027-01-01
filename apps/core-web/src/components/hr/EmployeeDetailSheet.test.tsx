import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { Employee } from '@/api/employees'
import deHr from '../../../../../locales/de/hr.json'
import { registerGermanUiForTests } from '@/test/german-ui'
import { EmployeeDetailSheet } from './EmployeeDetailSheet'

registerGermanUiForTests()

const scheduleDirty = vi.hoisted(() => ({ report: undefined as undefined | ((dirty: boolean) => void) }))

vi.mock('@/components/hr/WorkScheduleEditor', () => ({
  WorkScheduleEditor: ({ onDirtyChange }: { onDirtyChange?: (dirty: boolean) => void }) => {
    scheduleDirty.report = onDirtyChange
    return <div data-testid='work-schedule-editor' />
  },
}))
vi.mock('@/components/hr/InspectorEvidenceSection', () => ({
  InspectorEvidenceSection: () => <div data-testid='inspector-evidence-section' />,
}))

const employee: Employee = {
  id: 'emp-1',
  name: 'Lukas Hofer',
  role: 'MECHANIC',
  plannable: true,
  isActive: true,
  sortOrder: 0,
  motherLanguageCode: null,
  hiredOn: '2024-03-01',
  userId: null,
  annualLeaveMinutes: 12875,
  carryoverMinutes: 60,
  leaveBalanceYear: 2025,
  remainingLeaveMinutes: 11000,
  entitledLeaveMinutes: 11000,
  averageWorkdayMinutes: 480,
  leaveCountry: 'DE',
  leaveEntitlementMonths: 12,
  leaveRaiseMinutes: null,
  createdAt: '2024-03-01T00:00:00.000Z',
  updatedAt: '2024-03-01T00:00:00.000Z',
}

const accounts = { members: [], labels: new Map(), isLoading: false, isError: false, canRead: true } as never

function renderSheet(overrides: Partial<Parameters<typeof EmployeeDetailSheet>[0]> = {}) {
  const props = {
    open: true,
    onOpenChange: vi.fn(),
    employee,
    canEdit: true,
    canEditMaster: true,
    otherSite: false,
    accounts,
    accountError: null,
    masterSaving: false,
    leaveSaving: false,
    avgMinutes: 480,
    allowanceDays: '',
    onAllowanceDaysChange: vi.fn(),
    carryoverDays: '0.1',
    onCarryoverChange: vi.fn(),
    onSaveMaster: vi.fn().mockResolvedValue(true),
    onSaveLeave: vi.fn(),
    ...overrides,
  }
  render(<EmployeeDetailSheet {...props} />)
  return props
}

function pressEscape() {
  fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
}

afterEach(cleanup)

describe('EmployeeDetailSheet', () => {
  it('shows the four sections with master data open and one save button per section', () => {
    renderSheet()

    for (const title of Object.values(deHr.employees.detailSheet.sections)) {
      expect(screen.getByRole('button', { name: title })).toBeInTheDocument()
    }
    expect(screen.getByLabelText(deHr.employees.columns.name)).toHaveValue('Lukas Hofer')
    expect(screen.getAllByRole('button', { name: deHr.employees.detailSheet.saveMaster })).toHaveLength(1)
    expect(screen.queryByRole('button', { name: deHr.workSchedule.newVersion })).not.toBeInTheDocument()
  })

  it('saves name, hire date and the rest of the master data with one button', async () => {
    const { onSaveMaster } = renderSheet()
    const save = screen.getByRole('button', { name: deHr.employees.detailSheet.saveMaster })
    expect(save).toBeDisabled()

    fireEvent.change(screen.getByLabelText(deHr.employees.columns.name), { target: { value: 'Lukas H.' } })
    fireEvent.change(screen.getByLabelText(deHr.employees.detailSheet.hireDate), { target: { value: '2024-05-01' } })
    expect(screen.getByTestId('employee-section-master-dirty')).toHaveTextContent(deHr.employees.detailSheet.unsaved)
    fireEvent.click(save)

    await waitFor(() => expect(onSaveMaster).toHaveBeenCalledTimes(1))
    expect(onSaveMaster).toHaveBeenCalledWith(expect.objectContaining({ name: 'Lukas H.', hiredOn: '2024-05-01', role: 'MECHANIC' }))
  })

  it('asks before closing with an unsaved leave allowance and closes after "discard"', async () => {
    const { onOpenChange } = renderSheet({ allowanceDays: '25' })

    pressEscape()
    fireEvent.click(await screen.findByRole('button', { name: deHr.employees.detailSheet.discard }))

    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it('warns for unsaved work schedule input reported by the editor', async () => {
    const { onOpenChange } = renderSheet()
    act(() => scheduleDirty.report?.(true))

    pressEscape()

    expect(await screen.findByText(deHr.employees.detailSheet.unsavedTitle)).toBeInTheDocument()
    expect(onOpenChange).not.toHaveBeenCalled()
  })

  it('keeps the unsaved hint when saving fails', async () => {
    const { onSaveMaster } = renderSheet({ onSaveMaster: vi.fn().mockResolvedValue(false) })
    fireEvent.change(screen.getByLabelText(deHr.employees.columns.name), { target: { value: 'Lukas H.' } })
    fireEvent.click(screen.getByRole('button', { name: deHr.employees.detailSheet.saveMaster }))

    await waitFor(() => expect(onSaveMaster).toHaveBeenCalledWith(expect.objectContaining({ name: 'Lukas H.' })))
    expect(screen.getByTestId('employee-section-master-dirty')).toBeInTheDocument()
  })

  it('hides schedule and leave of an employee of another site and says why (AUT-4932)', () => {
    renderSheet({ otherSite: true })
    const { sections, otherSite } = deHr.employees.detailSheet

    expect(screen.getByTestId('employee-other-site')).toHaveTextContent(otherSite)
    expect(screen.queryByRole('button', { name: sections.schedule })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: sections.leave })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: sections.evidence })).toBeInTheDocument()
    expect(screen.getByLabelText(deHr.employees.columns.name)).toBeEnabled()
  })

  it('keeps master data read-only without employee.update but leave stays editable', () => {
    renderSheet({ canEditMaster: false })

    expect(screen.getByLabelText(deHr.employees.columns.name)).toBeDisabled()
    expect(screen.queryByRole('button', { name: deHr.employees.detailSheet.saveMaster })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: deHr.employees.detailSheet.sections.evidence })).toBeInTheDocument()
  })

  it('lets employee.update without HR edit access change name and role but shows hire date as text', async () => {
    const { onSaveMaster } = renderSheet({ canEdit: false, canEditMaster: true })

    expect(screen.getByLabelText(deHr.employees.columns.name)).toBeEnabled()
    expect(screen.getByRole('combobox', { name: deHr.employees.columns.role })).toBeEnabled()
    expect(screen.getByRole('combobox', { name: deHr.employees.columns.active })).toBeEnabled()
    expect(screen.getByRole('combobox', { name: deHr.employees.columns.motherLanguage })).toBeEnabled()
    expect(document.querySelector('input#employee-edit-hired-on')).toBeNull()
    expect(document.querySelector('p#employee-edit-hired-on')).toHaveTextContent('01.03.2024')

    fireEvent.change(screen.getByLabelText(deHr.employees.columns.name), { target: { value: 'Lukas H.' } })
    fireEvent.click(screen.getByRole('button', { name: deHr.employees.detailSheet.saveMaster }))
    await waitFor(() => expect(onSaveMaster).toHaveBeenCalledWith(expect.objectContaining({ name: 'Lukas H.' })))
  })

  it('shows master data read-only without edit access', () => {
    renderSheet({ canEdit: false, canEditMaster: false })

    expect(screen.getByLabelText(deHr.employees.columns.name)).toBeDisabled()
    expect(screen.queryByRole('button', { name: deHr.employees.detailSheet.saveMaster })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: deHr.employees.detailSheet.sections.evidence })).not.toBeInTheDocument()
  })
})
