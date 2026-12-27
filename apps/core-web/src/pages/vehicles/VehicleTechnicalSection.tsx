import { useTranslation } from 'react-i18next'
import { z } from 'zod'
import { InlineEdit } from '@/components/inline-edit/InlineEdit'
import {
  COLOR_MAX_LENGTH,
  NATIONAL_CODE_MAX_LENGTH,
  hasEngine,
  isPowerKwInput,
  isVehicleType,
  type VehicleType,
} from '@/components/vehicles/vehicle-technical'
import { VehicleTechnicalSelect } from '@/components/vehicles/VehicleTechnicalSelect'
import type { VehicleDetailResponse } from './vehicle-detail-model'

export type VehicleTechnicalPatch = {
  vehicle_type?: VehicleType | null
  fuel_type?: string | null
  power_kw?: number | null
  color?: string | null
  national_code?: string | null
}

type Props = {
  vehicle: VehicleDetailResponse
  onSave: (patch: VehicleTechnicalPatch) => Promise<void>
}

/** Technical data of the vehicle record, editable in place. */
export function VehicleTechnicalSection({ vehicle, onSave }: Props) {
  const { t } = useTranslation('vehicles')
  const engine = hasEngine(vehicle.vehicle_type)
  // The save hook already shows the error toast; a select keeps the stored value then.
  const choose = (patch: VehicleTechnicalPatch) => void onSave(patch).catch(() => undefined)
  const textFields = [
    {
      key: 'power_kw',
      label: t('technical.powerKw'),
      value: vehicle.power_kw == null ? '' : String(vehicle.power_kw),
      schema: z.string().refine(isPowerKwInput, t('technical.powerRange')),
      toPatch: (next: string) => ({ power_kw: next.trim() ? Number(next) : null }),
      hidden: !engine,
    },
    {
      key: 'color',
      label: t('technical.color'),
      value: vehicle.color,
      schema: z.string().max(COLOR_MAX_LENGTH),
      toPatch: (next: string) => ({ color: next.trim() || null }),
    },
    {
      key: 'national_code',
      label: t('technical.nationalCode'),
      value: vehicle.national_code,
      schema: z.string().max(NATIONAL_CODE_MAX_LENGTH),
      toPatch: (next: string) => ({ national_code: next.trim() || null }),
    },
  ]
  return (
    <div className="space-y-3 border-t pt-3" data-testid="vehicle-technical-section">
      <h3 className="text-sm font-semibold text-foreground">{t('technical.title')}</h3>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <div className="text-muted-foreground">{t('technical.vehicleType')}</div>
          <VehicleTechnicalSelect
            kind="vehicleType"
            aria-label={t('technical.vehicleType')}
            value={vehicle.vehicle_type ?? ''}
            onChange={(next) => choose({ vehicle_type: isVehicleType(next) ? next : null })}
          />
        </div>
        {engine ? (
          <div>
            <div className="text-muted-foreground">{t('technical.fuelType')}</div>
            <VehicleTechnicalSelect
              kind="fuelType"
              aria-label={t('technical.fuelType')}
              value={vehicle.fuel_type ?? ''}
              onChange={(next) => choose({ fuel_type: next || null })}
            />
          </div>
        ) : null}
        {textFields
          .filter((field) => !field.hidden)
          .map((field) => (
            <div key={field.key}>
              <div className="text-muted-foreground">{field.label}</div>
              <InlineEdit
                value={field.value}
                schema={field.schema}
                ariaLabel={field.label}
                emptyText={t('shared.emDash')}
                onSave={(next) => onSave(field.toPatch(next))}
              />
            </div>
          ))}
      </div>
    </div>
  )
}
