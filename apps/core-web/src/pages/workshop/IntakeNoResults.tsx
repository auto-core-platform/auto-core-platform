import { useTranslation } from 'react-i18next'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import type { WorkshopSearchResponse } from '@/api/types'
import { Button } from '@/components/ui/button'
import { Empty, EmptyContent, EmptyDescription } from '@/components/ui/empty'
import { IntakeWriteGate } from './IntakeWriteGate'

/** Empty state of the intake search with the way to register a new vehicle. */
export function IntakeNoResults({ results, search, isLoading, canRegister, onRegister }: {
  results: WorkshopSearchResponse['data'] | undefined
  search: string
  isLoading: boolean
  canRegister: boolean
  onRegister: () => void
}) {
  const { t } = useTranslation('workshop')
  const empty = Boolean(results) && results?.vehicles.length === 0 && results.customers.length === 0
  if (!empty || search.length < 2 || isLoading) return null
  return (
    <Empty className="border">
      {!results?.suggestions && <EmptyDescription>{t('intakeDashboard.noResults')}</EmptyDescription>}
      <IntakeWriteGate allowed={canRegister}>
        <EmptyContent>
          <Button variant="outline" data-action-id={ENTITY_ACTION_IDS.vehicleCreate} className="max-md:min-h-11" onClick={onRegister}>{t('intakeDashboard.registerNew')}</Button>
        </EmptyContent>
      </IntakeWriteGate>
    </Empty>
  )
}
