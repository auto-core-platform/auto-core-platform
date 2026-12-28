import { useWatch, type UseFormReturn } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { useAccess } from '@/access/use-access'
import { useVehicleIdentityLookup } from '@/api/vehicles'
import { Button } from '@/components/ui/button'
import { canResolveVehicleIdentity } from '@/features/actions/action-role-predicates'
import type { VehicleFormValues } from './vehicle-dialog-values'
import { normalizeVin, vinProblem } from './vehicle-vin'

/** Make and year the provider knows for the typed VIN. Applying fills empty fields only (AUT-3644). */
export function VehicleVinSuggestion({ hidden, form }: { hidden: boolean; form: UseFormReturn<VehicleFormValues> }) {
  const { t } = useTranslation('vehicles')
  const access = useAccess()
  const [typedVin, make, year] = useWatch({ control: form.control, name: ['vin', 'make', 'year'] })
  const vin = normalizeVin(typedVin)
  const complete = !hidden && vin !== '' && vinProblem(vin) === null
  const lookup = useVehicleIdentityLookup(vin, complete && canResolveVehicleIdentity(access))
  const suggestion = complete ? lookup.data?.suggestion : null
  if (!suggestion) return null

  const fillMake = !make.trim()
  const fillYear = !year && suggestion.year !== null
  const apply = () => {
    const options = { shouldDirty: true, shouldValidate: form.formState.isSubmitted }
    if (fillMake) form.setValue('make', suggestion.make, options)
    if (fillYear) form.setValue('year', String(suggestion.year), options)
  }

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 text-sm" data-testid="vehicle-vin-suggestion">
      <span role="status">
        {t('vinSuggestion.text', { value: [suggestion.make, suggestion.year].filter(Boolean).join(', ') })}
      </span>
      {(fillMake || fillYear) && (
        <Button type="button" variant="outline" className="min-h-11" data-action-exempt="ui-state" onClick={apply}>
          {t('vinSuggestion.apply')}
        </Button>
      )}
    </div>
  )
}
