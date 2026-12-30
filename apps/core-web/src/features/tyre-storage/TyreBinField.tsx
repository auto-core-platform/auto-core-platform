import { useTranslation } from 'react-i18next'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { sameBinKey, type BinOccupancyGate } from './use-bin-occupancy-gate'

/** Dialog-local field helper, not a registry action. */
const SUGGEST_ACTION_ID = 'tyreSet.bin.suggest'

type Props = {
  id: string
  label: string
  value: string
  onChange: (binLabel: string) => void
  gate: BinOccupancyGate
  disabled?: boolean
  /** After a save attempt: an unconfirmed occupied bin is marked as the field to fix. */
  showErrors?: boolean
}

/** Bin input with the occupancy warning (set numbers, confirm to share the bin) and the next free bin as a suggestion. */
export function TyreBinField({ id, label, value, onChange, gate, disabled, showErrors }: Props) {
  const { t } = useTranslation('inventory')
  const occupied = gate.occupants.length > 0
  const showSuggestion = Boolean(gate.suggestion) && sameBinKey(gate.suggestion) !== sameBinKey(value)
  const occupants = gate.occupants.map((set) => set.customerName ? `${set.number} (${set.customerName})` : set.number).join(', ')
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{label}</Label>
      <Input id={id} className="min-h-11" value={value} maxLength={64} disabled={disabled}
        aria-describedby={occupied ? `${id}-occupied` : undefined} onChange={(event) => onChange(event.target.value)} />
      {showSuggestion && (
        <Button type="button" variant="outline" className="min-h-11" disabled={disabled} data-action-id={SUGGEST_ACTION_ID} data-testid={`${id}-suggestion`}
          onClick={() => onChange(gate.suggestion)}>
          {t('tyreStorage.binOccupancy.suggest', { bin: gate.suggestion })}
        </Button>
      )}
      {occupied && (
        <Alert id={`${id}-occupied`} data-testid={`${id}-occupied`} className="space-y-1">
          <p>{t('tyreStorage.binOccupancy.occupied', { occupants })}</p>
          <div data-invalid={showErrors && gate.blocked ? 'true' : undefined}>
            <Label htmlFor={`${id}-confirm`} className="flex min-h-11 items-center gap-2">
              <Checkbox id={`${id}-confirm`} checked={gate.confirmed} disabled={disabled} aria-invalid={showErrors && gate.blocked}
                onCheckedChange={(next) => gate.setConfirmed(next === true)} />
              {t('tyreStorage.binOccupancy.confirm')}
            </Label>
          </div>
        </Alert>
      )}
    </div>
  )
}
