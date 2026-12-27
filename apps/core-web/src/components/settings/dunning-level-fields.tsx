import { useTranslation } from 'react-i18next'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { MoneyInput } from '@/components/ui/money-input'
import { Textarea } from '@/components/ui/textarea'
import type { LevelDraft } from './dunning-level-draft'

type Props = { draft: LevelDraft; onChange: (patch: Partial<LevelDraft>) => void }

function ConsumerFee({ draft, onChange }: Props) {
  const { t } = useTranslation('finance')
  const id = `dunning-level-${draft.level}`
  if (draft.level === 0) {
    return (
      <div className='space-y-1'>
        <Label htmlFor={`${id}-fee`}>{t('dunning.settings.privateFee')}</Label>
        <Input id={`${id}-fee`} value='' disabled className='min-h-11' aria-describedby={`${id}-free`} />
        <p id={`${id}-free`} className='text-xs text-muted-foreground'>
          {t('dunning.settings.reminderFree')}
        </p>
      </div>
    )
  }
  return (
    <div className='space-y-2 sm:col-span-2'>
      <p id={`${id}-agb`} className='rounded-md border bg-muted/40 p-2 text-sm'>
        {t('dunning.settings.agbNotice')}
      </p>
      <div className='flex min-h-11 items-center gap-3'>
        <Checkbox
          id={`${id}-agb-ok`}
          checked={draft.agbConfirmed}
          onCheckedChange={(checked) =>
            onChange(checked === true ? { agbConfirmed: true } : { agbConfirmed: false, fee: '0,00' })
          }
        />
        <Label htmlFor={`${id}-agb-ok`} className='flex min-h-11 items-center'>
          {t('dunning.settings.agbConfirm')}
        </Label>
      </div>
      <Label htmlFor={`${id}-fee`}>{t('dunning.settings.privateFee')}</Label>
      <MoneyInput
        id={`${id}-fee`}
        className='min-h-11'
        value={draft.fee}
        disabled={!draft.agbConfirmed}
        aria-describedby={`${id}-agb`}
        onValueChange={(fee) => onChange({ fee })}
      />
    </div>
  )
}

export function DunningLevelFields({ draft, onChange }: Props) {
  const { t } = useTranslation('finance')
  const id = `dunning-level-${draft.level}`
  return (
    <fieldset className='space-y-3 rounded-lg border p-3' data-testid={id}>
      <legend className='px-1 text-sm font-medium'>
        {draft.level === 0 ? t('dunning.settings.reminder') : t('dunning.level', { level: draft.level })}
      </legend>
      <div className='grid gap-3 sm:grid-cols-2'>
        <div className='space-y-1'>
          <Label htmlFor={`${id}-days`}>{t('dunning.settings.daysAfterDue')}</Label>
          <Input
            id={`${id}-days`}
            inputMode='numeric'
            className='min-h-11'
            value={draft.daysAfterDue}
            onChange={(event) => onChange({ daysAfterDue: event.target.value })}
          />
        </div>
        <div className='space-y-1'>
          <Label htmlFor={`${id}-deadline`}>{t('dunning.settings.deadlineDays')}</Label>
          <Input
            id={`${id}-deadline`}
            inputMode='numeric'
            className='min-h-11'
            value={draft.deadlineDays}
            onChange={(event) => onChange({ deadlineDays: event.target.value })}
          />
        </div>
        <div className='space-y-1'>
          <Label htmlFor={`${id}-min`}>{t('dunning.settings.minAmount')}</Label>
          <MoneyInput
            id={`${id}-min`}
            className='min-h-11'
            value={draft.minAmount}
            onValueChange={(minAmount) => onChange({ minAmount })}
          />
        </div>
        <div className='space-y-1'>
          <Label htmlFor={`${id}-postage`}>{t('dunning.settings.postage')}</Label>
          <MoneyInput
            id={`${id}-postage`}
            className='min-h-11'
            value={draft.postage}
            onValueChange={(postage) => onChange({ postage })}
          />
        </div>
        <ConsumerFee draft={draft} onChange={onChange} />
      </div>
      <div className='space-y-1'>
        <Label htmlFor={`${id}-de`}>{t('dunning.settings.textDe')}</Label>
        <Textarea id={`${id}-de`} value={draft.textDe} onChange={(event) => onChange({ textDe: event.target.value })} />
      </div>
      <div className='space-y-1'>
        <Label htmlFor={`${id}-en`}>{t('dunning.settings.textEn')}</Label>
        <Textarea id={`${id}-en`} value={draft.textEn} onChange={(event) => onChange({ textEn: event.target.value })} />
      </div>
    </fieldset>
  )
}
