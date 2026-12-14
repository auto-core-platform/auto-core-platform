import { useTranslation } from 'react-i18next'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'

type Option = { id: string; name: string }

type PlannerResourceFieldsProps = {
  bays: Option[]
  mechanics: Option[]
  bayId: string
  onBayChange: (bayId: string) => void
  mechanicId: string | null
  onMechanicChange: (mechanicId: string | null) => void
}

/** Bay and optional mechanic of the planner create dialog. */
export function PlannerResourceFields({
  bays,
  mechanics,
  bayId,
  onBayChange,
  mechanicId,
  onMechanicChange,
}: PlannerResourceFieldsProps) {
  const { t } = useTranslation('workshop')
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      <div className="space-y-2">
        <Label className={REQUIRED_LABEL_CLASS}>{t('planner.createSheet.bay')}</Label>
        <Select value={bayId} onValueChange={onBayChange}>
          <SelectTrigger aria-required>
            <SelectValue placeholder={t('planner.createSheet.selectBay')} />
          </SelectTrigger>
          <SelectContent>
            {bays.map((bay) => (
              <SelectItem key={bay.id} value={bay.id}>{bay.name}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="space-y-2">
        <Label>{t('planner.createSheet.mechanicOptional')}</Label>
        <Select
          value={mechanicId ?? 'none'}
          onValueChange={(value) => onMechanicChange(value === 'none' ? null : value)}
        >
          <SelectTrigger>
            <SelectValue placeholder={t('planner.createSheet.unassigned')} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="none">{t('planner.createSheet.unassigned')}</SelectItem>
            {mechanics.map((mechanic) => (
              <SelectItem key={mechanic.id} value={mechanic.id}>
                {mechanic.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
    </div>
  )
}
