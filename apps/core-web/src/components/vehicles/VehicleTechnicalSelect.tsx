import { useTranslation } from 'react-i18next'
import { FUEL_TYPES, VEHICLE_TYPES, isFuelType, isVehicleType } from './vehicle-technical'

type Props = {
  kind: 'vehicleType' | 'fuelType'
  value: string
  onChange: (next: string) => void
  'aria-label'?: string
  id?: string
}

/** Native select for vehicle type and fuel type; keeps a stored value that is not in the list. */
export function VehicleTechnicalSelect({ kind, value, onChange, ...props }: Props) {
  const { t } = useTranslation('common')
  const options: readonly string[] = kind === 'vehicleType' ? VEHICLE_TYPES : FUEL_TYPES
  const label = (option: string) => {
    if (kind === 'vehicleType' && isVehicleType(option)) return t(`vehicleType.${option}`)
    return kind === 'fuelType' && isFuelType(option) ? t(`fuelType.${option}`) : option
  }
  return (
    <select
      {...props}
      className="h-11 w-full rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      value={value}
      onChange={(event) => onChange(event.target.value)}
    >
      <option value="">—</option>
      {value && !options.includes(value) ? <option value={value}>{value}</option> : null}
      {options.map((option) => (
        <option key={option} value={option}>
          {label(option)}
        </option>
      ))}
    </select>
  )
}
