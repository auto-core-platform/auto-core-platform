import { useTranslation } from 'react-i18next'

/** Per-wheel damage notes; renders nothing when the wheel has none. */
export function TyreWheelDamages({ damages }: { damages?: string[] }) {
  const { t } = useTranslation('workshop')
  if (!damages || damages.length === 0) return null
  return (
    <div data-testid="tyre-wheel-damages" className="text-sm">
      <p className="text-muted-foreground">{t('tyreReport.damages')}</p>
      <ul className="list-disc space-y-0.5 pl-5 break-words">
        {damages.map((damage, index) => (
          <li key={`${index}-${damage}`}>{damage}</li>
        ))}
      </ul>
    </div>
  )
}
