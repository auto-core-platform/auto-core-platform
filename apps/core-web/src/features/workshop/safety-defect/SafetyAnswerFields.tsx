import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import type { SafetyAnswerDraft } from './safety-answer'

/** "Kunde informiert?" with Ja or Nein, and on Ja the name of the person who was informed. */
export function SafetyAnswerFields({
  value,
  onChange,
}: {
  value: SafetyAnswerDraft
  onChange: (value: SafetyAnswerDraft) => void
}) {
  const { t } = useTranslation('workshop')
  const id = useId()
  return (
    <div className='space-y-2'>
      <fieldset aria-required='true'>
        <legend className={REQUIRED_LABEL_CLASS}>{t('safetyDefect.question')}</legend>
        <div className='flex gap-4'>
          {[true, false].map((informed) => (
            <label key={String(informed)} className='flex min-h-11 min-w-11 cursor-pointer items-center gap-2'>
              <input
                type='radio'
                name={id}
                className='size-5'
                checked={value.informed === informed}
                onChange={() => onChange({ ...value, informed })}
              />
              {t(informed ? 'safetyDefect.yes' : 'safetyDefect.no')}
            </label>
          ))}
        </div>
      </fieldset>
      {value.informed ? (
        <div className='space-y-1'>
          <Label htmlFor={`${id}-name`} className={REQUIRED_LABEL_CLASS}>
            {t('safetyDefect.nameLabel')}
          </Label>
          <Input
            id={`${id}-name`}
            value={value.name}
            maxLength={120}
            aria-required='true'
            onChange={(event) => onChange({ ...value, name: event.target.value })}
          />
        </div>
      ) : null}
    </div>
  )
}
