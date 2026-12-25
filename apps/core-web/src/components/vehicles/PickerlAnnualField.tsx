import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Checkbox } from '@/components/ui/checkbox'
import { InfoHint } from '@/components/ui/info-hint'

type PickerlAnnualFieldProps = {
  checked: boolean
  /** A rejected promise restores the stored value; the caller reports the error. */
  onChange: (next: boolean) => void | Promise<void>
}

/** "Jährlich fällig" switch of a vehicle (AUT-3664); shown to Austrian businesses only. */
export function PickerlAnnualField({ checked, onChange }: PickerlAnnualFieldProps) {
  const { t } = useTranslation('vehicles')
  // The chosen value stays shown, and the box disabled, until the refetched vehicle carries it.
  const [pending, setPending] = useState<boolean | null>(null)
  const id = useId()
  if (pending !== null && pending === checked) setPending(null)

  const change = async (next: boolean) => {
    setPending(next)
    try {
      await onChange(next)
    } catch {
      // The save already showed its error; the box goes back to the stored value.
      setPending(null)
    }
  }

  return (
    <div className="flex items-center gap-2 text-sm">
      <label htmlFor={id} className="flex min-h-11 items-center gap-3">
        <Checkbox
          id={id}
          checked={pending ?? checked}
          disabled={pending !== null}
          onCheckedChange={(next) => void change(next === true)}
        />
        <span>{t('pickerlAnnual.label')}</span>
      </label>
      <InfoHint label={t('pickerlAnnual.classInfoAria')}>{t('pickerlAnnual.classInfo')}</InfoHint>
    </div>
  )
}
