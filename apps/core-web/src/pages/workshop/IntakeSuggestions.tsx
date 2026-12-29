import { useTranslation } from 'react-i18next'
import { IntakeSearchResults, type IntakeSearchResultsProps } from './IntakeSearchResults'

/** "Meinten Sie …": similar records for a search without a hit, above the way to register a new vehicle. */
export function IntakeSuggestions({ results, ...actions }: Omit<IntakeSearchResultsProps, 'activeVehicleId' | 'results'> & {
  results: IntakeSearchResultsProps['results'] | undefined
}) {
  const { t } = useTranslation('workshop')
  if (!results) return null
  return (
    <section aria-labelledby="intake-suggestions-title" className="space-y-3">
      <h2 id="intake-suggestions-title" className="text-lg font-semibold">{t('intakeDashboard.didYouMean')}</h2>
      <IntakeSearchResults results={results} {...actions} />
    </section>
  )
}
