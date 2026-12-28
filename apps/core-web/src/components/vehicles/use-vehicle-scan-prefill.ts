import { useState } from 'react'
import type { UseFormReturn } from 'react-hook-form'
import type { VehicleRegulatoryValues } from './VehicleRegulatorySection'
import type { VehicleFormValues } from './vehicle-dialog-values'
import { planScanPrefill } from './vehicle-scan-prefill'

/** Writes a read registration certificate into the empty fields of the vehicle dialog. */
export function useVehicleScanPrefill(
  form: UseFormReturn<VehicleFormValues>,
  regulatory: VehicleRegulatoryValues,
  setRegulatory: (update: (current: VehicleRegulatoryValues) => VehicleRegulatoryValues) => void,
) {
  /** Counts scans that filled a value under "Weitere Angaben", which then opens. */
  const [reveal, setReveal] = useState(0)

  const apply = (fields: Parameters<typeof planScanPrefill>[0]) => {
    const plan = planScanPrefill(fields, { ...form.getValues(), ...regulatory })
    for (const [name, value] of Object.entries(plan.form)) {
      form.setValue(name as keyof typeof plan.form, value, {
        shouldDirty: true,
        shouldValidate: form.formState.isSubmitted,
      })
    }
    if (Object.keys(plan.regulatory).length > 0) {
      setRegulatory((current) => ({ ...current, ...plan.regulatory }))
    }
    if (plan.form.national_code || Object.keys(plan.regulatory).length > 0) setReveal((count) => count + 1)
    return plan.rows
  }

  return { apply, reveal }
}
