import * as React from 'react'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'

import type { Employee, EmployeeRole } from '@/api/employees'
import {
  buildMasterPatch,
  DEFAULT_LANGUAGE_VALUE,
  type EmployeeMasterFormState,
  type EmployeeMasterPatch,
  isSortOrderValid,
  toMasterFormState,
} from '@/components/hr/employee-master-form'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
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

type EmployeeMasterFormProps = {
  employee: Employee
  onSave: (patch: EmployeeMasterPatch) => Promise<void>
}

/** One form, one explicit Save: nothing here is written before the button is pressed. */
export function EmployeeMasterForm({ employee, onSave }: EmployeeMasterFormProps) {
  const { t } = useTranslation('hr')
  const [form, setForm] = React.useState<EmployeeMasterFormState>(() => toMasterFormState(employee))
  const [saving, setSaving] = React.useState(false)

  const patch = buildMasterPatch(employee, form)
  const dirty = Object.keys(patch).length > 0
  const valid = isSortOrderValid(form.sortOrder)

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!dirty || !valid || saving) return
    setSaving(true)
    try {
      await onSave(patch)
    } catch {
      // the action already toasted; the form keeps the user's input
    } finally {
      setSaving(false)
    }
  }

  return (
    <form onSubmit={(event) => void submit(event)} className='space-y-4' data-testid='employee-master-form'>
      <div className='grid gap-4 sm:grid-cols-2'>
        <div className='space-y-2'>
          <Label htmlFor='employee-edit-role'>{t('employees.columns.role')}</Label>
          <Select value={form.role} onValueChange={(role) => setForm((prev) => ({ ...prev, role: role as EmployeeRole }))}>
            <SelectTrigger id='employee-edit-role' className='h-11'>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {EMPLOYEE_ROLE_OPTIONS.map((role) => (
                <SelectItem key={role} value={role} className='min-h-11'>
                  {formatRoleLabel(role, t)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className='space-y-2'>
          <Label htmlFor='employee-edit-language'>{t('employees.columns.motherLanguage')}</Label>
          <Select
            value={form.motherLanguageCode}
            onValueChange={(code) => setForm((prev) => ({ ...prev, motherLanguageCode: code }))}
          >
            <SelectTrigger id='employee-edit-language' className='h-11'>
              <SelectValue>
                {getLanguageLabel(form.motherLanguageCode === DEFAULT_LANGUAGE_VALUE ? null : form.motherLanguageCode, t)}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={DEFAULT_LANGUAGE_VALUE} className='min-h-11'>
                {t('employees.languageDefault')}
              </SelectItem>
              {SOURCE_LANGUAGE_CODES.map((code) => (
                <SelectItem key={code} value={code} className='min-h-11'>
                  {formatSourceLanguage(code)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className='space-y-2'>
          <Label htmlFor='employee-edit-active'>{t('employees.columns.active')}</Label>
          <Select
            value={form.isActive ? 'yes' : 'no'}
            onValueChange={(value) => setForm((prev) => ({ ...prev, isActive: value === 'yes' }))}
          >
            <SelectTrigger id='employee-edit-active' className='h-11'>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value='yes' className='min-h-11'>{t('employees.yes')}</SelectItem>
              <SelectItem value='no' className='min-h-11'>{t('employees.no')}</SelectItem>
            </SelectContent>
          </Select>
        </div>

        <div className='space-y-2'>
          <Label htmlFor='employee-edit-sort-order'>{t('employees.columns.sortOrder')}</Label>
          <Input
            id='employee-edit-sort-order'
            type='number'
            min={0}
            step={1}
            className='h-11'
            value={form.sortOrder}
            aria-invalid={!valid}
            onChange={(event) => setForm((prev) => ({ ...prev, sortOrder: event.target.value }))}
          />
          {!valid ? (
            <p role='alert' className='text-xs text-destructive'>
              {t('employees.validation.sortOrderNonNegative')}
            </p>
          ) : null}
        </div>

        <div className='space-y-2'>
          <Label htmlFor='employee-edit-hired-on'>{t('employees.columns.hireDate')}</Label>
          <Input
            id='employee-edit-hired-on'
            type='date'
            className='h-11'
            value={form.hiredOn}
            onChange={(event) => setForm((prev) => ({ ...prev, hiredOn: event.target.value }))}
          />
        </div>
      </div>

      <div className='flex flex-wrap gap-2'>
        <Button type='submit' className='min-h-11' disabled={!dirty || !valid || saving}>
          {saving ? t('employees.createDialog.saving') : t('employees.detailSheet.saveMaster')}
        </Button>
        <Button
          type='button'
          variant='outline'
          className='min-h-11'
          disabled={!dirty || saving}
          onClick={() => setForm(toMasterFormState(employee))}
        >
          {t('employees.detailSheet.resetMaster')}
        </Button>
      </div>
    </form>
  )
}

type EmployeeMasterSectionProps = EmployeeMasterFormProps & { canEdit: boolean }

/** Editable form for HR editors; everyone else only reads the hire date. */
export function EmployeeMasterSection({ employee, canEdit, onSave }: EmployeeMasterSectionProps) {
  const { t } = useTranslation('hr')
  // keyed: other sheet actions replace the employee object but must keep unsaved edits
  if (canEdit) return <EmployeeMasterForm key={employee.id} employee={employee} onSave={onSave} />
  return (
    <div className='space-y-1'>
      <Label>{t('employees.detailSheet.hireDate')}</Label>
      <p className='text-sm'>{employee.hiredOn ?? t('employees.notSet')}</p>
    </div>
  )
}
