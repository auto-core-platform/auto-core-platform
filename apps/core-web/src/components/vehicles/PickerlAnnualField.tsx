import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Checkbox } from '@/components/ui/checkbox'
import { InfoHint } from '@/components/ui/info-hint'

type PickerlAnnualFieldProps = {
  checked: boolean
  /** A returned promise keeps the box disabled until the save finished; its error is reported by the caller. */
  onChange: (next: boolean) => void | Promise<void>
}

/** "Jährlich fällig" switch of a vehicle (AUT-3664); shown to Austrian businesses only. */
export function PickerlAnnualField({ checked, onChange }: PickerlAnnualFieldProps) {
  const { t } = useTranslation('vehicles')
  const [saving, setSaving] = useState(false)
  const id = useId()

  const change = async (next: boolean) => {
    setSaving(true)
    try {
      await onChange(next)
    } catch {
      // The save already showed its error; the box keeps the stored value.
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="flex items-center gap-2 text-sm">
      <label htmlFor={id} className="flex min-h-11 items-center gap-3">
        <Checkbox
          id={id}
          checked={checked}
          disabled={saving}
          onCheckedChange={(next) => void change(next === true)}
        />
        <span>{t('pickerlAnnual.label')}</span>
      </label>
      <InfoHint label={t('pickerlAnnual.classInfoAria')}>{t('pickerlAnnual.classInfo')}</InfoHint>
    </div>
  )
}
