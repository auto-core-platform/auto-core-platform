import { useTranslation } from 'react-i18next'
import type { components } from '@/api/generated/openapi'

type RimType = components['schemas']['TyreRimType']

const RIM_TYPES: readonly RimType[] = ['ALLOY', 'STEEL', 'NONE']

/** One tap per rim answer. `null` or `''`: nobody has said, so nothing is selected. */
export function RimTypeChoice({ id, value, onChange, disabled = false }: {
  id: string
  value: RimType | '' | null | undefined
  onChange: (rimType: RimType) => void
  disabled?: boolean
}) {
  const { t } = useTranslation('inventory')
  return (
    <fieldset className="space-y-2" disabled={disabled}>
      <legend className="mb-2 text-sm font-medium">{t('tyreStorage.detail.recorded.rim')}</legend>
      <div className="grid grid-cols-3 gap-2">
        {RIM_TYPES.map((rimType) => (
          <label key={rimType}
            className="flex min-h-11 cursor-pointer items-center justify-center rounded-md border border-input px-2 text-center text-sm has-checked:border-primary has-checked:bg-primary has-checked:text-primary-foreground has-focus-visible:ring-2 has-focus-visible:ring-ring has-disabled:cursor-not-allowed has-disabled:opacity-50">
            <input type="radio" className="sr-only" name={id} value={rimType} checked={value === rimType}
              onChange={() => onChange(rimType)} />
            {t(`tyreStorage.detail.rimType.${rimType}`)}
          </label>
        ))}
      </div>
    </fieldset>
  )
}
