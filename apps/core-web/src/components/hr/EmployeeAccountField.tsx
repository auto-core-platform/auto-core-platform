import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'

import type { Employee } from '@/api/employees'
import type { TenantMember } from '@/api/tenant-members'
import { StatusBadge } from '@/components/status/StatusBadge'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import {
  employeeAccountLabel,
  isLinkedElsewhere,
  memberLabel,
  NO_ACCOUNT_VALUE,
  selectableMembers,
  sortAccountOptions,
} from '@/components/hr/employee-account'
import { formatTenantMemberRole } from '@/lib/i18n/enum-labels'

type EmployeeAccountFieldProps = {
  employee: Employee
  members: TenantMember[] | undefined
  membersLoading: boolean
  membersFailed: boolean
  accountLabels: Map<string, string>
  /** userId -> employee that already holds the account. */
  linked?: Map<string, { employeeId: string; name: string }>
  canEdit: boolean
  disabled: boolean
  error?: string | null
  onChange: (userId: string | null) => void
}

/** True for a mechanic without login: they cannot use the queue or clock in themselves. */
export function isMechanicWithoutAccount(employee: Pick<Employee, 'role' | 'userId' | 'isActive'>): boolean {
  return employee.role === 'MECHANIC' && employee.isActive && !employee.userId
}

function accountText(
  employee: Pick<Employee, 'userId' | 'userEmail' | 'userDisplayName'>,
  accountLabels: Map<string, string>,
  t: TFunction<'hr'>,
): string {
  if (!employee.userId) return t('employees.notLinked')
  return employeeAccountLabel(employee, accountLabels) ?? t('employees.account.linked')
}

type LinkedMap = Map<string, { employeeId: string; name: string }>

type AccountPickerProps = {
  employee: Pick<Employee, 'id' | 'role'>
  linked: LinkedMap
  userId: string | null | undefined
  options: TenantMember[]
  currentText: string
  disabled: boolean
  onChange: (userId: string | null) => void
}

function AccountPicker({ employee, linked, userId, options, currentText, disabled, onChange }: AccountPickerProps) {
  const { t } = useTranslation('hr')
  return (
    <Select
      value={userId ?? NO_ACCOUNT_VALUE}
      onValueChange={(value) => onChange(value === NO_ACCOUNT_VALUE ? null : value)}
      disabled={disabled}
    >
      <SelectTrigger id='employee-account-select' className='h-11 w-full' aria-label={t('employees.account.label')}>
        <SelectValue placeholder={t('employees.account.placeholder')}>{currentText}</SelectValue>
      </SelectTrigger>
      <SelectContent className='max-w-[min(var(--radix-select-content-available-width),calc(100vw-2rem))]'>
        <SelectItem value={NO_ACCOUNT_VALUE} className='min-h-11'>
          {t('employees.account.none')}
        </SelectItem>
        {sortAccountOptions(options, linked, employee).map((member) => {
          const holder = isLinkedElsewhere(linked, member.userId, employee.id) ? linked.get(member.userId) : undefined
          return (
            <SelectItem
              key={member.userId}
              value={member.userId}
              className='min-h-11 whitespace-normal break-words'
              disabled={Boolean(holder)}
            >
              <span className='block'>{memberLabel(member)}</span>
              <span className='block text-xs text-muted-foreground'>
                {formatTenantMemberRole(member.role)}
                {holder ? ` · ${t('employees.account.linkedTo', { name: holder.name })}` : ''}
              </span>
            </SelectItem>
          )
        })}
      </SelectContent>
    </Select>
  )
}

type AccountMessagesProps = {
  error: string | null | undefined
  loadFailed: boolean
  empty: boolean
  mechanicWithoutAccount: boolean
}

function AccountMessages({ error, loadFailed, empty, mechanicWithoutAccount }: AccountMessagesProps) {
  const { t } = useTranslation('hr')
  return (
    <>
      {error ? (
        <p className='text-xs text-destructive' role='alert' data-testid='employee-account-error'>
          {error}
        </p>
      ) : null}
      {loadFailed ? (
        <p className='text-xs text-destructive' role='alert'>
          {t('employees.account.loadFailed')}
        </p>
      ) : null}
      {empty ? <p className='text-xs text-muted-foreground'>{t('employees.account.empty')}</p> : null}
      {mechanicWithoutAccount ? (
        <div data-testid='employee-account-warning' role='status'>
          <StatusBadge status='PAUSED' label={t('employees.account.mechanicWithoutAccount')} className='h-auto whitespace-normal' />
        </div>
      ) : null}
    </>
  )
}

export function EmployeeAccountField({
  employee,
  members,
  membersLoading,
  membersFailed,
  accountLabels,
  linked,
  canEdit,
  disabled,
  error,
  onChange,
}: EmployeeAccountFieldProps) {
  const { t } = useTranslation('hr')
  const options = selectableMembers(members, employee.userId)
  const currentText = accountText(employee, accountLabels, t)
  const showPicker = canEdit && !membersFailed

  return (
    <div className='space-y-1 sm:col-span-2' data-testid='employee-account-field'>
      <Label htmlFor='employee-account-select'>{t('employees.account.label')}</Label>
      {showPicker ? (
        <AccountPicker
          employee={employee}
          linked={linked ?? new Map()}
          userId={employee.userId}
          options={options}
          currentText={currentText}
          disabled={disabled || membersLoading}
          onChange={onChange}
        />
      ) : (
        <p className='break-words text-sm' data-testid='employee-account-readonly'>
          {currentText}
        </p>
      )}
      <AccountMessages
        error={error}
        loadFailed={canEdit && membersFailed}
        empty={showPicker && !membersLoading && options.length === 0}
        mechanicWithoutAccount={isMechanicWithoutAccount(employee)}
      />
    </div>
  )
}

/** Table cell: account name + e-mail (never the UUID) and the mechanic hint. */
export function EmployeeAccountCell({ employee, accountLabels }: { employee: Employee; accountLabels: Map<string, string> }) {
  const { t } = useTranslation('hr')
  const text = accountText(employee, accountLabels, t)

  return (
    <div className='max-w-[22rem] space-y-0.5 text-xs'>
      <span className='block truncate' title={text}>
        {employee.userEmail ? (
          <>
            {employee.userDisplayName ? `${employee.userDisplayName} (` : null}
            <span data-csv-part='email'>{employee.userEmail}</span>
            {employee.userDisplayName ? ')' : null}
          </>
        ) : (
          text
        )}
      </span>
      {isMechanicWithoutAccount(employee) ? (
        <div data-testid='employee-account-row-warning'>
          <StatusBadge status='PAUSED' label={t('employees.account.mechanicShort')} className='whitespace-normal' />
        </div>
      ) : null}
    </div>
  )
}
