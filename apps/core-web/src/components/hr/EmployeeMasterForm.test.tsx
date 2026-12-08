import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { Employee } from '@/api/employees'
import deHr from '../../../../../locales/de/hr.json'
import { registerGermanUiForTests } from '@/test/german-ui'
import { EmployeeMasterSection } from './EmployeeMasterForm'

registerGermanUiForTests()

const employee = {
  id: 'e1',
  name: 'Ada',
  role: 'MECHANIC',
  isActive: true,
  sortOrder: 1,
  userId: null,
  motherLanguageCode: null,
  hiredOn: '2024-03-01',
} as Employee

afterEach(cleanup)

describe('EmployeeMasterSection', () => {
  it('keeps unsaved edits when another sheet action replaces the employee object', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined)
    const { rerender } = render(<EmployeeMasterSection employee={employee} canEdit onSave={onSave} />)

    fireEvent.change(screen.getByLabelText(deHr.employees.columns.sortOrder), { target: { value: '8' } })
    // e.g. linking a login account saves immediately and swaps the employee object
    rerender(<EmployeeMasterSection employee={{ ...employee, userId: 'user-1' }} canEdit onSave={onSave} />)

    expect(screen.getByLabelText(deHr.employees.columns.sortOrder)).toHaveValue(8)
    const save = screen.getByRole('button', { name: deHr.employees.detailSheet.saveMaster })
    expect(save).toBeEnabled()
    fireEvent.click(save)
    await waitFor(() => expect(onSave).toHaveBeenCalledWith({ sortOrder: 8 }))
  })

  it('resets the form when another employee is shown', () => {
    const { rerender } = render(<EmployeeMasterSection employee={employee} canEdit onSave={vi.fn()} />)
    fireEvent.change(screen.getByLabelText(deHr.employees.columns.sortOrder), { target: { value: '8' } })
    rerender(<EmployeeMasterSection employee={{ ...employee, id: 'e2', sortOrder: 3 }} canEdit onSave={vi.fn()} />)

    expect(screen.getByLabelText(deHr.employees.columns.sortOrder)).toHaveValue(3)
  })
})
