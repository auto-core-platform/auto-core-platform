import { useTranslation } from 'react-i18next'

import { Checkbox } from '@/components/ui/checkbox'
import { InfoHint } from '@/components/ui/info-hint'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { parseEuroInput } from '@/lib/euro-input'
import type { EditItemValues } from './edit-item-values'

/** The typed core charge as a number; null when empty, undefined when it is not a valid amount. */
export function readCoreCharge(text: string): number | null | undefined {
  if (!text.trim()) return null
  const value = parseEuroInput(text)
  return value !== null && value >= 0 ? value : undefined
}

type Values = Pick<EditItemValues, 'exchangePart' | 'coreCharge' | 'starterBattery'>
type Change = <K extends keyof Values>(field: K, value: EditItemValues[K]) => void

function Flag({ id, label, checked, onChange }: { id: string; label: string; checked: boolean; onChange: (next: boolean) => void }) {
  return (
    <div className="flex min-h-11 items-center gap-2">
      <Checkbox id={id} checked={checked} onCheckedChange={(next) => onChange(next === true)} />
      <Label htmlFor={id} className="flex min-h-11 items-center font-normal">{label}</Label>
    </div>
  )
}

/** AUT-644: what makes a part propose a core charge or a battery deposit. */
export function CorePartFields({ values, onChange }: { values: Values; onChange: Change }) {
  const { t } = useTranslation('inventory')
  const invalid = readCoreCharge(values.coreCharge) === undefined
  return (
    <div className="grid gap-1">
      <div className="flex items-center gap-2">
        <p className="text-sm font-medium">{t('coreParts.title')}</p>
        <InfoHint label={t('coreParts.hintLabel')}>{t('coreParts.hint')}</InfoHint>
      </div>
      <Flag id="edit-exchange-part" label={t('coreParts.exchange')} checked={values.exchangePart} onChange={(next) => onChange('exchangePart', next)} />
      {values.exchangePart ? (
        <div className="grid gap-2">
          <Label htmlFor="edit-core-charge">{t('coreParts.charge')}</Label>
          <Input
            id="edit-core-charge"
            inputMode="decimal"
            value={values.coreCharge}
            aria-invalid={invalid || undefined}
            aria-describedby={invalid ? 'edit-submit-reason' : undefined}
            onChange={(event) => onChange('coreCharge', event.target.value)}
          />
        </div>
      ) : null}
      <Flag id="edit-starter-battery" label={t('coreParts.battery')} checked={values.starterBattery} onChange={(next) => onChange('starterBattery', next)} />
    </div>
  )
}
