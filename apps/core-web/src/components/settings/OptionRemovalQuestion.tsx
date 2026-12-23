import { useTranslation } from 'react-i18next'
import { AlertTriangle } from 'lucide-react'
import type { CustomFieldEntity } from '@/api/custom-fields'
import { mobileFieldTextClass } from '@/lib/mobile-field-text'
import type { UsedOption } from './use-option-removal'

type Props = {
  entity: CustomFieldEntity
  /** Removed options in use; `null` while there is nothing to ask. */
  used: UsedOption[] | null
  options: string[]
  targets: Record<string, string>
  onTarget: (value: string, to: string) => void
}

/** AUT-3531: per removed option in use, convert the stored values or keep them. */
export function OptionRemovalQuestion({ entity, used, options, targets, onTarget }: Props) {
  const { t } = useTranslation('settings')
  if (!used) return null
  return (
    <div role="alert" data-testid="option-removal-question" className="space-y-3 rounded-md border border-warning/40 bg-muted/50 p-3">
      {used.map(({ value, count }) => (
        <div key={value} className="space-y-1.5">
          <p className="flex items-start gap-2 text-sm font-medium">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
            <span className="min-w-0 wrap-anywhere">
              {t(`customFields.removal.used.${entity}`, { count, value })}
            </span>
          </p>
          <select
            className={`min-h-11 w-full min-w-0 rounded-md border border-input bg-background px-2 ${mobileFieldTextClass}`}
            aria-label={t('customFields.removal.choice', { value })}
            value={targets[value] ?? ''}
            onChange={(event) => onTarget(value, event.target.value)}
          >
            <option value="">{t('customFields.removal.keep')}</option>
            {options.map((option) => (
              <option key={option} value={option}>
                {t('customFields.removal.moveTo', { option })}
              </option>
            ))}
          </select>
        </div>
      ))}
    </div>
  )
}
