import * as React from 'react'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'

import type { Employee, EmployeeRole } from '@/api/employees'
import { EmployeeAccountField } from '@/components/hr/EmployeeAccountField'
import { EmployeePlannableField } from '@/components/hr/EmployeePlannableField'
import { defaultPlannable } from '@/components/hr/employee-plannable'
import type { useEmployeeAccounts } from '@/components/hr/employee-account'
import {
  DEFAULT_LANGUAGE_VALUE,
  isMasterDraftDirty,
  isSortOrderValid,
  masterDraftFromEmployee,
  type MasterDraft,
} from '@/components/hr/employee-detail-drafts'
import { useReportDirty } from '@/components/hr/useReportDirty'
import { Button } from '@/components/ui/button'
import { DateField } from '@/components/ui/date-field'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { formatDate } from '@/lib/format/display'
import { SOURCE_LANGUAGE_CODES, formatSourceLanguage } from '@/constants/voice-languages'

export const EMPLOYEE_ROLE_OPTIONS: EmployeeRole[] = [
  'MECHANIC',
  'SERVICE_ADVISOR',
  'PARTS_CLERK',
  'WORKSHOP_MANAGER',
  'SALES',
  'ACCOUNTING',
  'APPRENTICE',
  'DETAILER',
  'OTHER',
]

export function formatRoleLabel(role: EmployeeRole, t: TFunction<'hr'>) {
  const roleKey = `employees.roles.${role}` as 'employees.roles.MECHANIC'
  return t(roleKey)
}

export function getLanguageLabel(code: string | null | undefined, t: TFunction<'hr'>) {
  if (!code) return t('employees.languageDefault')
  return formatSourceLanguage(code)
}

/** A role with another default resets the plannable checkbox to that default. */
function roleChange(role: EmployeeRole, draft: MasterDraft): Partial<MasterDraft> {
  const next = defaultPlannable(role)
  return next === defaultPlannable(draft.role) ? { role } : { role, plannable: next }
}

type EmployeeMasterDataSectionProps = {
  employee: Employee
  canEdit: boolean
  /** Hire date is HR data: needs HR edit access on top of `canEdit`. */
  canEditHiredOn: boolean
  saving: boolean
  accounts: ReturnType<typeof useEmployeeAccounts>
  accountError: string | null
  onDirtyChange: (dirty: boolean) => void
  onSave: (draft: MasterDraft) => Promise<boolean>
}

function languageLabel(code: string, defaultLabel: string): string {
  return code ? formatSourceLanguage(code) : defaultLabel
}

type HiredOnFieldProps = { canEdit: boolean; value: string; disabled: boolean; onChange: (value: string) => void }

/** Hire date is HR data: an input with HR edit access, plain text otherwise. */
function HiredOnField({ canEdit, value, disabled, onChange }: HiredOnFieldProps) {
  if (!canEdit) {
    return (
      <p id='employee-edit-hired-on' className='flex min-h-11 items-center text-sm'>
        {formatDate(value || null)}
      </p>
    )
  }
  return <DateField id='employee-edit-hired-on' value={value} disabled={disabled} className='h-11' onChange={onChange} />
}

function MasterSaveButton({ visible, disabled, saving }: { visible: boolean; disabled: boolean; saving: boolean }) {
  const { t } = useTranslation('hr')
  if (!visible) return null
  return (
    <Button type='submit' disabled={disabled} className='min-h-11'>
      {saving ? t('employees.createDialog.saving') : t('employees.detailSheet.saveMaster')}
    </Button>
  )
}

/** Name, role, hire date, language and login account: edited as a draft, stored by one button. */
export function EmployeeMasterDataSection({
  employee,
  canEdit,
  canEditHiredOn,
  saving,
  accounts,
  accountError,
  onDirtyChange,
  onSave,
}: EmployeeMasterDataSectionProps) {
  const { t } = useTranslation('hr')
  const [draft, setDraft] = React.useState<MasterDraft>(() => masterDraftFromEmployee(employee))
  const dirty = isMasterDraftDirty(draft, employee)

  useReportDirty(dirty, onDirtyChange)

  const patch = (change: Partial<MasterDraft>) => setDraft((current) => ({ ...current, ...change }))
  const disabled = !canEdit || saving
  const sortOrderValid = isSortOrderValid(draft.sortOrder)
  const defaultLanguage = t('employees.languageDefault')

  return (
    <form
      className='space-y-4'
      data-testid='employee-master-form'
      onSubmit={(event) => {
        event.preventDefault()
        void onSave(draft)
      }}
    >
      <div className='grid gap-4 sm:grid-cols-2'>
        <div className='space-y-1 sm:col-span-2'>
          <Label htmlFor='employee-edit-name'>{t('employees.columns.name')}</Label>
          <Input
            id='employee-edit-name'
            value={draft.name}
            disabled={disabled}
            className='h-11'
            onChange={(event) => patch({ name: event.target.value })}
          />
        </div>
        <div className='space-y-1'>
          <Label htmlFor='employee-edit-role'>{t('employees.columns.role')}</Label>
          <Select value={draft.role} disabled={disabled} onValueChange={(role) => patch(roleChange(role as EmployeeRole, draft))}>
            <SelectTrigger id='employee-edit-role' className='h-11 w-full'>
              <SelectValue>{t(`employees.roles.${draft.role}`)}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              {EMPLOYEE_ROLE_OPTIONS.map((role) => (
                <SelectItem key={role} value={role} className='min-h-11'>
                  {t(`employees.roles.${role}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className='space-y-1'>
          <Label htmlFor='employee-edit-hired-on'>{t('employees.detailSheet.hireDate')}</Label>
          <HiredOnField
            canEdit={canEditHiredOn}
            value={draft.hiredOn}
            disabled={disabled}
            onChange={(hiredOn) => patch({ hiredOn })}
          />
        </div>
        <div className='sm:col-span-2'>
          <EmployeePlannableField
            id='employee-edit-plannable'
            checked={draft.plannable}
            disabled={disabled}
            onChange={(plannable) => patch({ plannable })}
          />
        </div>
        <div className='space-y-1 sm:col-span-2'>
          <Label htmlFor='employee-edit-language'>{t('employees.columns.motherLanguage')}</Label>
          <Select
            value={draft.motherLanguageCode || DEFAULT_LANGUAGE_VALUE}
            disabled={disabled}
            onValueChange={(code) => patch({ motherLanguageCode: code === DEFAULT_LANGUAGE_VALUE ? '' : code })}
          >
            <SelectTrigger id='employee-edit-language' className='h-11 w-full'>
              <SelectValue>{languageLabel(draft.motherLanguageCode, defaultLanguage)}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={DEFAULT_LANGUAGE_VALUE} className='min-h-11'>
                {defaultLanguage}
              </SelectItem>
              {SOURCE_LANGUAGE_CODES.map((code) => (
                <SelectItem key={code} value={code} className='min-h-11'>
                  {formatSourceLanguage(code)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className='space-y-1'>
          <Label htmlFor='employee-edit-active'>{t('employees.columns.active')}</Label>
          <Select
            value={draft.isActive ? 'yes' : 'no'}
            disabled={disabled}
            onValueChange={(value) => patch({ isActive: value === 'yes' })}
          >
            <SelectTrigger id='employee-edit-active' className='h-11 w-full'>
              <SelectValue>{draft.isActive ? t('employees.yes') : t('employees.no')}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value='yes' className='min-h-11'>
                {t('employees.yes')}
              </SelectItem>
              <SelectItem value='no' className='min-h-11'>
                {t('employees.no')}
              </SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div className='space-y-1'>
          <Label htmlFor='employee-edit-sort-order'>{t('employees.columns.sortOrder')}</Label>
          <Input
            id='employee-edit-sort-order'
            type='number'
            min={0}
            step={1}
            value={draft.sortOrder}
            disabled={disabled}
            className='h-11'
            aria-invalid={!sortOrderValid}
            onChange={(event) => patch({ sortOrder: event.target.value })}
          />
          {!sortOrderValid ? (
            <p role='alert' className='text-xs text-destructive'>
              {t('employees.validation.sortOrderNonNegative')}
            </p>
          ) : null}
        </div>
        <EmployeeAccountField
          employee={{ ...employee, userId: draft.userId }}
          members={accounts.members}
          membersLoading={accounts.isLoading}
          membersFailed={accounts.isError}
          accountLabels={accounts.labels}
          linked={accounts.linked}
          canEdit={canEdit && accounts.canRead}
          disabled={saving}
          error={accountError}
          onChange={(userId) => patch({ userId })}
        />
      </div>
      <MasterSaveButton visible={canEdit} disabled={!dirty || !sortOrderValid || saving} saving={saving} />
    </form>
  )
}
