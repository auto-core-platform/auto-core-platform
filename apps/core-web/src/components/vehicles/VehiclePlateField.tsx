import type { Control } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { FormControl, FormField, FormItem, FormLabel, FormMessage } from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import type { components } from '@/api/generated/openapi'

type Values = Omit<components['schemas']['CreateVehicleDto'], 'customer_id'>

type Props = {
    control: Control<Values>
    /** Looks the plate up when the field is left; typing clears an earlier hint. */
    onLeave: (plate: string | null | undefined) => void
    onType: () => void
}

export function VehiclePlateField({ control, onLeave, onType }: Props) {
    const { t } = useTranslation('vehicles')
    return (
        <FormField
            control={control}
            name="plate"
            render={({ field }) => (
                <FormItem>
                    <FormLabel>{t('dialog.plate')}</FormLabel>
                    <FormControl>
                        <Input
                            {...field}
                            value={field.value ?? ''}
                            onChange={(event) => {
                                onType()
                                field.onChange(event.target.value.toUpperCase())
                            }}
                            onBlur={() => {
                                field.onBlur()
                                onLeave(field.value)
                            }}
                        />
                    </FormControl>
                    <FormMessage />
                </FormItem>
            )}
        />
    )
}
