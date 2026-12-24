import { useTranslation } from 'react-i18next'
import type { LegalEntityRecord } from '@/api/site-admin'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'

export function LegalEntityNameField({
  value,
  error,
  existing,
  onChange,
  onOpenExisting,
}: {
  value: string
  error: string | null
  existing: LegalEntityRecord | undefined
  onChange: (value: string) => void
  onOpenExisting: (id: string) => void
}) {
  const { t } = useTranslation('settings')
  return (
    <div className="grid gap-2">
      <Label htmlFor="legal-entity-name" className={REQUIRED_LABEL_CLASS}>{t('legalEntities.create.nameLabel')}</Label>
      <Input
        id="legal-entity-name"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={t('legalEntities.create.namePlaceholder')}
        aria-required
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? 'legal-entity-name-error' : undefined}
      />
      {error ? (
        <p
          id="legal-entity-name-error"
          role="alert"
          className="flex flex-wrap items-center gap-x-3 text-sm text-destructive"
        >
          <span>{error}</span>
          {existing ? (
            <button
              type="button"
              className="min-h-11 font-medium underline underline-offset-4"
              onClick={() => onOpenExisting(existing.id)}
            >
              {t('legalEntities.create.openExisting')}
            </button>
          ) : null}
        </p>
      ) : null}
    </div>
  )
}
