import { useTranslation } from 'react-i18next'
import { IntakeSearchResults, type IntakeSearchResultsProps } from './IntakeSearchResults'

/** "Meinten Sie …": similar records for a search without a hit, above the way to register a new vehicle. */
export function IntakeSuggestions(props: Omit<IntakeSearchResultsProps, 'activeVehicleId'>) {
  const { t } = useTranslation('workshop')
  return (
    <section aria-labelledby="intake-suggestions-title" className="space-y-3">
      <h2 id="intake-suggestions-title" className="text-lg font-semibold">{t('intakeDashboard.didYouMean')}</h2>
      <IntakeSearchResults {...props} />
    </section>
  )
}
