import { useWatch, type Control } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { FormControl, FormField, FormItem, FormLabel, FormMessage } from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import type { VehicleFormValues } from './vehicle-dialog-values'
import { COLOR_MAX_LENGTH, NATIONAL_CODE_MAX_LENGTH, hasEngine, isPowerKwInput } from './vehicle-technical'
import { VehicleTechnicalSelect } from './VehicleTechnicalSelect'

/** Vehicle type, motor data, colour and national code of the vehicle dialog. A trailer shows no motor fields. */
export function VehicleTechnicalFields({ control }: { control: Control<VehicleFormValues> }) {
  const { t } = useTranslation('vehicles')
  const engine = hasEngine(useWatch({ control, name: 'vehicle_type' }))
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
      <FormField
        control={control}
        name="vehicle_type"
        render={({ field }) => (
          <FormItem>
            <FormLabel>{t('technical.vehicleType')}</FormLabel>
            <FormControl>
              <VehicleTechnicalSelect kind="vehicleType" value={field.value} onChange={field.onChange} />
            </FormControl>
          </FormItem>
        )}
      />
      {engine ? (
        <>
          <FormField
            control={control}
            name="fuel_type"
            render={({ field }) => (
              <FormItem>
                <FormLabel>{t('technical.fuelType')}</FormLabel>
                <FormControl>
                  <VehicleTechnicalSelect kind="fuelType" value={field.value} onChange={field.onChange} />
                </FormControl>
              </FormItem>
            )}
          />
          <FormField
            control={control}
            name="engine_code"
            render={({ field }) => (
              <FormItem>
                <FormLabel>{t('dialog.engineCode')}</FormLabel>
                <FormControl>
                  <Input {...field} value={field.value ?? ''} />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
          <FormField
            control={control}
            name="power_kw"
            rules={{ validate: (value) => isPowerKwInput(value) || t('technical.powerRange') }}
            render={({ field }) => (
              <FormItem>
                <FormLabel>{t('technical.powerKw')}</FormLabel>
                <FormControl>
                  <Input {...field} inputMode="numeric" />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
        </>
      ) : null}
      <FormField
        control={control}
        name="color"
        render={({ field }) => (
          <FormItem>
            <FormLabel>{t('technical.color')}</FormLabel>
            <FormControl>
              <Input {...field} maxLength={COLOR_MAX_LENGTH} />
            </FormControl>
          </FormItem>
        )}
      />
      <FormField
        control={control}
        name="national_code"
        render={({ field }) => (
          <FormItem>
            <FormLabel>{t('technical.nationalCode')}</FormLabel>
            <FormControl>
              <Input {...field} maxLength={NATIONAL_CODE_MAX_LENGTH} />
            </FormControl>
          </FormItem>
        )}
      />
    </div>
  )
}
