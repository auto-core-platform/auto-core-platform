import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import type * as React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { Employee } from '@/api/employees'
import type { TenantMember } from '@/api/tenant-members'
import deHr from '../../../../../locales/de/hr.json'
import { registerGermanUiForTests } from '@/test/german-ui'
import { EmployeeAccountField, isMechanicWithoutAccount } from './EmployeeAccountField'
import { buildLinkedAccountMap, buildMemberLabelMap, memberLabel, NO_ACCOUNT_VALUE, selectableMembers } from './employee-account'

registerGermanUiForTests()

// Radix Select needs pointer APIs jsdom lacks: a native select keeps the value/onChange contract testable.
vi.mock('@/components/ui/select', () => ({
  Select: ({
    value,
    onValueChange,
    disabled,
    children,
  }: {
    value: string
    onValueChange: (value: string) => void
    disabled?: boolean
    children: React.ReactNode
  }) => (
    <select
      aria-label='account-native'
      value={value}
      disabled={disabled}
      onChange={(event) => onValueChange(event.target.value)}
    >
      {children}
    </select>
  ),
  SelectTrigger: () => null,
  SelectValue: () => null,
  SelectContent: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  SelectItem: ({ value, disabled, children }: { value: string; disabled?: boolean; children: React.ReactNode }) => (
    <option value={value} disabled={disabled}>
      {children}
    </option>
  ),
}))

const member = (overrides: Partial<TenantMember>): TenantMember =>
  ({
    id: 'm-1',
    tenantId: 't-1',
    userId: 'user-1',
    email: 'markus@example.com',
    firstName: 'Markus',
    lastName: 'Huber',
    role: 'TECH',
    isActive: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  }) as TenantMember

const employee = (overrides: Partial<Employee> = {}): Employee =>
  ({ id: 'e-1', name: 'Markus Huber', role: 'MECHANIC', isActive: true, userId: null, ...overrides }) as Employee

afterEach(cleanup)

function renderField(props: Partial<React.ComponentProps<typeof EmployeeAccountField>> = {}) {
  const onChange = vi.fn()
  render(
    <EmployeeAccountField
      employee={employee()}
      members={[member({}), member({ userId: 'user-2', email: 'gone@example.com', firstName: null, lastName: null, isActive: false })]}
      membersLoading={false}
      membersFailed={false}
      accountLabels={new Map()}
      canEdit
      disabled={false}
      onChange={onChange}
      {...props}
    />,
  )
  return onChange
}

describe('EmployeeAccountField', () => {
  it('links the chosen member by user id and offers name + email, no UUID', () => {
    const onChange = renderField()

    expect(screen.getByText('Markus Huber (markus@example.com)')).toBeInTheDocument()
    expect(screen.queryByText('gone@example.com')).not.toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('account-native'), { target: { value: 'user-1' } })
    expect(onChange).toHaveBeenCalledWith('user-1')
  })

  it('marks accounts linked to another employee as disabled and lists them last', () => {
    const members = [
      member({ userId: 'taken', email: 'taken@example.com', firstName: 'Eva', lastName: 'Berger', role: 'TECH' }),
      member({ userId: 'admin', email: 'admin@example.com', firstName: null, lastName: null, role: 'ADMIN' }),
      member({}),
    ]
    renderField({ members, linked: buildLinkedAccountMap([{ id: 'e-2', name: 'Lukas Hofer', userId: 'taken' }]) })

    const options = screen.getAllByRole('option').map((option) => option.textContent)
    expect(options.slice(1)).toEqual([
      'Markus Huber (markus@example.com)Mechaniker',
      'admin@example.comAdministrator',
      'Eva Berger (taken@example.com)Mechaniker · verknüpft mit Lukas Hofer',
    ])
    expect(screen.getByRole('option', { name: /taken@example.com/ })).toBeDisabled()
    expect(screen.getByRole('option', { name: /^admin@/ })).toBeEnabled()
  })

  it('keeps the own account selectable', () => {
    renderField({
      employee: employee({ userId: 'user-1' }),
      linked: buildLinkedAccountMap([{ id: 'e-1', name: 'Markus Huber', userId: 'user-1' }]),
    })
    expect(screen.getByRole('option', { name: /markus@example.com/ })).toBeEnabled()
  })

  it('removes the account via the "no account" option', () => {
    const onChange = renderField({ employee: employee({ userId: 'user-1' }), accountLabels: new Map([['user-1', 'Markus Huber (markus@example.com)']]) })

    expect(screen.getByLabelText('account-native')).toHaveValue('user-1')
    fireEvent.change(screen.getByLabelText('account-native'), { target: { value: NO_ACCOUNT_VALUE } })
    expect(onChange).toHaveBeenCalledWith(null)
  })

  it('warns when a mechanic has no account and clears the warning once linked', () => {
    renderField()
    expect(screen.getByTestId('employee-account-warning')).toHaveTextContent(deHr.employees.account.mechanicWithoutAccount)
    cleanup()
    renderField({ employee: employee({ userId: 'user-1' }) })
    expect(screen.queryByTestId('employee-account-warning')).not.toBeInTheDocument()
  })

  it('shows an error state when the accounts cannot be loaded', () => {
    renderField({ members: undefined, membersFailed: true })
    expect(screen.getByRole('alert')).toHaveTextContent(deHr.employees.account.loadFailed)
    expect(screen.queryByLabelText('account-native')).not.toBeInTheDocument()
  })

  it('shows an empty state without selectable members', () => {
    renderField({ members: [] })
    expect(screen.getByText(deHr.employees.account.empty)).toBeInTheDocument()
  })

  it('is read-only without edit access', () => {
    renderField({ canEdit: false, employee: employee({ userId: 'user-1' }) })
    expect(screen.queryByLabelText('account-native')).not.toBeInTheDocument()
    expect(screen.getByTestId('employee-account-readonly')).toHaveTextContent(deHr.employees.account.linked)
  })
})

describe('employee-account helpers', () => {
  it('formats labels without UUIDs and falls back to the e-mail', () => {
    expect(memberLabel(member({}))).toBe('Markus Huber (markus@example.com)')
    expect(memberLabel(member({ firstName: null, lastName: null }))).toBe('markus@example.com')
    expect(buildMemberLabelMap([member({})]).get('user-1')).toBe('Markus Huber (markus@example.com)')
  })

  it('keeps an inactive member selectable only for the employee that holds it', () => {
    const inactive = member({ userId: 'user-2', isActive: false })
    expect(selectableMembers([member({}), inactive], null)).toHaveLength(1)
    expect(selectableMembers([member({}), inactive], 'user-2')).toHaveLength(2)
  })

  it('flags only active mechanics without account', () => {
    expect(isMechanicWithoutAccount(employee())).toBe(true)
    expect(isMechanicWithoutAccount(employee({ isActive: false }))).toBe(false)
    expect(isMechanicWithoutAccount(employee({ role: 'PARTS_CLERK' }))).toBe(false)
    expect(isMechanicWithoutAccount(employee({ userId: 'u' }))).toBe(false)
  })

  it('AUT-2593: the drawer keeps "Nicht verknüpft" for a non-mechanic without account, never a bare dash', () => {
    renderField({ employee: employee({ role: 'SALES' }), canEdit: false })

    expect(screen.getByText(deHr.employees.notLinked)).toBeInTheDocument()
    expect(screen.queryByText('—')).not.toBeInTheDocument()
  })
})
