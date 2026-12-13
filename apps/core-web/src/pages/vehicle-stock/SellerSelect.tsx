import { useTranslation } from 'react-i18next'
import type { Employee } from '@/api/employees'
import { mobileNativeSelectClass } from '@/lib/mobile-field-text'

/** Salesperson picker for the sale form and the margin report filter; `emptyLabel` is the "no seller" / "all" option. */
export function SellerSelect({
  employees,
  value,
  onChange,
  emptyLabel,
  label,
  disabled,
}: {
  employees: Employee[]
  value: string | null
  onChange: (next: string | null) => void
  emptyLabel: string
  label: string
  disabled?: boolean
}) {
  const { t } = useTranslation('vehicleStock')
  const known = value === null || employees.some((employee) => employee.id === value)
  return (
    <select
      aria-label={label}
      className={`${mobileNativeSelectClass} min-h-11 md:min-h-9`}
      disabled={disabled}
      value={value ?? ''}
      onChange={(event) => onChange(event.target.value || null)}
    >
      <option value="">{emptyLabel}</option>
      {known ? null : <option value={value}>{t('seller.unknown')}</option>}
      {employees.map((employee) => (
        <option key={employee.id} value={employee.id}>{employee.name}</option>
      ))}
    </select>
  )
}
