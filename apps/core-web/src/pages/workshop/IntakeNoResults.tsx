import { useTranslation } from 'react-i18next'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { Button } from '@/components/ui/button'
import { Empty, EmptyContent, EmptyDescription } from '@/components/ui/empty'
import { IntakeWriteGate } from './IntakeWriteGate'

/** Empty state of the intake search with the way to register a new vehicle. */
export function IntakeNoResults({ visible, canRegister, onRegister }: { visible: boolean, canRegister: boolean, onRegister: () => void }) {
  const { t } = useTranslation('workshop')
  if (!visible) return null
  return (
    <Empty className="border">
      <EmptyDescription>{t('intakeDashboard.noResults')}</EmptyDescription>
      <IntakeWriteGate allowed={canRegister}>
        <EmptyContent>
          <Button variant="outline" data-action-id={ENTITY_ACTION_IDS.vehicleCreate} className="max-md:min-h-11" onClick={onRegister}>{t('intakeDashboard.registerNew')}</Button>
        </EmptyContent>
      </IntakeWriteGate>
    </Empty>
  )
}
