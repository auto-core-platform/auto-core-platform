import * as React from 'react'
import { useTranslation } from 'react-i18next'

import type { Employee, EmployeeRole } from '@/api/employees'
import { EmployeeAccountField } from '@/components/hr/EmployeeAccountField'
import type { useEmployeeAccounts } from '@/components/hr/employee-account'
import {
  DEFAULT_LANGUAGE_VALUE,
  isMasterDraftDirty,
  masterDraftFromEmployee,
  type MasterDraft,
} from '@/components/hr/employee-detail-drafts'
import { useReportDirty } from '@/components/hr/useReportDirty'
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

type EmployeeMasterDataSectionProps = {
  employee: Employee
  canEdit: boolean
  saving: boolean
  accounts: ReturnType<typeof useEmployeeAccounts>
  accountError: string | null
  onDirtyChange: (dirty: boolean) => void
  onSave: (draft: MasterDraft) => Promise<boolean>
}

function languageLabel(code: string, defaultLabel: string): string {
  return code ? formatSourceLanguage(code) : defaultLabel
}

/** Name, role, hire date, language and login account: edited as a draft, stored by one button. */
export function EmployeeMasterDataSection({
  employee,
  canEdit,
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
          <Label htmlFor='employee-detail-name'>{t('employees.columns.name')}</Label>
          <Input
            id='employee-detail-name'
            value={draft.name}
            disabled={disabled}
            className='h-11'
            onChange={(event) => patch({ name: event.target.value })}
          />
        </div>
        <div className='space-y-1'>
          <Label htmlFor='employee-detail-role'>{t('employees.columns.role')}</Label>
          <Select value={draft.role} disabled={disabled} onValueChange={(role) => patch({ role: role as EmployeeRole })}>
            <SelectTrigger id='employee-detail-role' className='h-11 w-full'>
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
          <Label htmlFor='employee-detail-hired-on'>{t('employees.detailSheet.hireDate')}</Label>
          <Input
            id='employee-detail-hired-on'
            type='date'
            value={draft.hiredOn}
            disabled={disabled}
            className='h-11'
            onChange={(event) => patch({ hiredOn: event.target.value })}
          />
        </div>
        <div className='space-y-1 sm:col-span-2'>
          <Label htmlFor='employee-detail-language'>{t('employees.columns.motherLanguage')}</Label>
          <Select
            value={draft.motherLanguageCode || DEFAULT_LANGUAGE_VALUE}
            disabled={disabled}
            onValueChange={(code) => patch({ motherLanguageCode: code === DEFAULT_LANGUAGE_VALUE ? '' : code })}
          >
            <SelectTrigger id='employee-detail-language' className='h-11 w-full'>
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
        <EmployeeAccountField
          employee={{ ...employee, userId: draft.userId }}
          members={accounts.members}
          membersLoading={accounts.isLoading}
          membersFailed={accounts.isError}
          accountLabels={accounts.labels}
          canEdit={canEdit}
          disabled={saving}
          error={accountError}
          onChange={(userId) => patch({ userId })}
        />
      </div>
      {canEdit ? (
        <Button type='submit' disabled={!dirty || saving} className='min-h-11'>
          {saving ? t('employees.createDialog.saving') : t('employees.detailSheet.saveMaster')}
        </Button>
      ) : null}
    </form>
  )
}
