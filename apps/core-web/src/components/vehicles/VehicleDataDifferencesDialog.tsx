import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import type { components } from '@/api/generated/openapi'
import { useUpdateVehicle, type VehicleIdentityDifference } from '@/api/vehicles'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogClose, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { getErrorMessage } from '@/lib/error-utils'
import type { VehicleDataComparison } from './use-vehicle-data-lookup'
import { isFuelType } from './vehicle-technical'

type Field = VehicleIdentityDifference['field']
type Props = { comparison: VehicleDataComparison | null; onClose: () => void }

const LABEL_KEYS = {
  make: 'dialog.make',
  model: 'dialog.model',
  year: 'dialog.year',
  engine_code: 'dialog.engineCode',
  fuel_type: 'technical.fuelType',
  power_kw: 'technical.powerKw',
  hsn: 'dataDifferences.hsn',
  tsn: 'dataDifferences.tsn',
} as const satisfies Record<Field, string>

const REASON_ID = 'vehicle-data-differences-reason'

/** Old and new value per field; only the ticked ones are saved, and only over the value shown here (AUT-4745). */
export function VehicleDataDifferencesDialog({ comparison, onClose }: Props) {
  if (!comparison) return null
  return <DifferencesDialog key={comparison.vehicleId} comparison={comparison} onClose={onClose} />
}

function DifferencesDialog({ comparison, onClose }: { comparison: VehicleDataComparison; onClose: () => void }) {
  const { t } = useTranslation('vehicles')
  const { t: tc } = useTranslation('common')
  const update = useUpdateVehicle()
  const [selected, setSelected] = useState<Field[]>([])
  const reason = selected.length === 0 ? t('dataDifferences.selectFirst') : null

  const text = (field: Field, value: string | number) =>
    field === 'fuel_type' && isFuelType(value) ? tc(`fuelType.${value}`) : String(value)

  const toggle = (field: Field, checked: boolean) =>
    setSelected((previous) => (checked ? [...previous, field] : previous.filter((entry) => entry !== field)))

  const save = async (event: FormEvent) => {
    event.preventDefault()
    const chosen = comparison.differences.filter(({ field }) => selected.includes(field))
    const data = {
      ...Object.fromEntries(chosen.map(({ field, suggested }) => [field, suggested])),
      expected_values: Object.fromEntries(chosen.map(({ field, current }) => [field, current])),
    } as components['schemas']['UpdateVehicleDto']
    try {
      await update.mutateAsync({ id: comparison.vehicleId, data })
      toast.success(t('dataDifferences.saved'))
      onClose()
    } catch (error) {
      toast.error(getErrorMessage(error, t('dataDifferences.saveFailed')))
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent data-testid="vehicle-data-differences" aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>{t('dataDifferences.title')}</DialogTitle>
        </DialogHeader>
        <form onSubmit={(event) => void save(event)} className="space-y-4">
          <ul className="space-y-2">
            {comparison.differences.map(({ field, current, suggested }) => (
              <li key={field}>
                <label htmlFor={`vehicle-data-${field}`} className="flex min-h-11 cursor-pointer items-center gap-3 rounded-md border px-3 py-2">
                  <Checkbox id={`vehicle-data-${field}`} checked={selected.includes(field)} onCheckedChange={(checked) => toggle(field, checked === true)} />
                  <span className="min-w-0 space-y-0.5 break-words text-sm">
                    <span className="block font-medium">{t(LABEL_KEYS[field])}</span>
                    <span className="block text-muted-foreground">{t('dataDifferences.current', { value: text(field, current) })}</span>
                    <span className="block">{t('dataDifferences.suggested', { value: text(field, suggested) })}</span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
          <DialogFooter>
            <DialogClose asChild>
              <Button type="button" variant="outline" className="min-h-11">
                {t('dataDifferences.keep')}
              </Button>
            </DialogClose>
            <div className="flex flex-col gap-1">
              <Button
                type="submit"
                className="min-h-11"
                disabled={reason !== null || update.isPending}
                aria-describedby={disabledReasonDescribedBy(REASON_ID, reason)}
              >
                {t('dataDifferences.apply')}
              </Button>
              <DisabledReason id={REASON_ID} reason={reason} />
            </div>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
