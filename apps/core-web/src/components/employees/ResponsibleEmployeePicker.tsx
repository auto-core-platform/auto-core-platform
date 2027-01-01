import { useTranslation } from 'react-i18next'

import { InlineEditCommandPicker } from '@/components/inline-edit/InlineEditCommandPicker'
import { useResponsibleEmployees } from './use-responsible-employees'

const NOBODY = 'none'

export type ResponsiblePerson = {
  id?: string | null
  name?: string | null
  active?: boolean | null
}

/** The name as the record knows it, marked when the person left the company; null without a person. */
function usePersonName({ id, name, active }: ResponsiblePerson): string | null {
  const { t } = useTranslation('workshop')
  if (!id || !name) return null
  return active === false ? t('serviceAdvisor.inactive', { name }) : name
}

type ResponsibleEmployeeTextProps = {
  person: ResponsiblePerson
  /** Shown while nobody is set. */
  emptyText: string
}

export function ResponsibleEmployeeText({ person, emptyText }: ResponsibleEmployeeTextProps) {
  return <>{usePersonName(person) ?? emptyText}</>
}

type ResponsibleEmployeePickerProps = ResponsibleEmployeeTextProps & {
  /** The choice that removes the person. */
  noneLabel: string
  ariaLabel: string
  pending: boolean
  onChange: (employeeId: string | null) => Promise<void> | void
  testId?: string
}

/**
 * AUT-4906: chooses who is responsible for a record. A former employee stays visible as the current value and is not
 * offered again. Without `employee.read` it is plain text.
 */
export function ResponsibleEmployeePicker({
  person,
  emptyText,
  noneLabel,
  ariaLabel,
  pending,
  onChange,
  testId,
}: ResponsibleEmployeePickerProps) {
  const { offered, readable } = useResponsibleEmployees()
  const text = usePersonName(person) ?? emptyText
  if (!readable) return <>{text}</>
  return (
    <InlineEditCommandPicker
      value={person.id ?? NOBODY}
      options={[{ value: NOBODY, label: noneLabel }, ...offered.map(({ id, name }) => ({ value: id, label: name }))]}
      saveMode="server-confirmed"
      pending={pending}
      disabled={pending}
      ariaLabel={ariaLabel}
      listLabel={ariaLabel}
      // Also the closed label of a person who is not in the list: a former employee, or while the list loads.
      emptyText={text}
      className="h-8 w-auto min-w-44 max-w-full gap-1 border-transparent bg-transparent px-1.5 -ml-1.5 font-medium shadow-none hover:border-input max-md:h-11 pointer-coarse:h-11"
      testId={testId}
      onSave={(next) => onChange(next === NOBODY ? null : next)}
    />
  )
}
