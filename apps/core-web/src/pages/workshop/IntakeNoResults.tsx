import { useTranslation } from 'react-i18next'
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
          <Button variant="outline" className="max-md:min-h-11" onClick={onRegister}>{t('intakeDashboard.registerNew')}</Button>
        </EmptyContent>
      </IntakeWriteGate>
    </Empty>
  )
}
