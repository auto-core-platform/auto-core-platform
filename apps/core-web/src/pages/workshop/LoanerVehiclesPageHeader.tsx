import { useTranslation } from 'react-i18next'
import { History, Plus } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { RegistryActionByIdButton } from '@/features/actions/RegistryActionButton'
import { PAGE_HEADER_ROW } from '@/lib/page-header'
import type { useLoanerPageActions } from './use-loaner-page-actions'

type Props = {
  overdueCount: number | undefined
  buttonProps: ReturnType<typeof useLoanerPageActions>['fleetButtonProps']
}

/** Title with the overdue count, and the fleet-wide actions. */
export function LoanerVehiclesPageHeader({ overdueCount = 0, buttonProps }: Props) {
  const { t } = useTranslation('workshop')
  return (
    <div className={PAGE_HEADER_ROW}>
      <div className='min-w-0 max-sm:w-full'>
        <div className='flex items-center gap-3'>
          <h1 className='text-2xl font-semibold tracking-tight'>{t('loaner.title')}</h1>
          {overdueCount > 0 ? (
            <Badge variant='destructive' className='tabular-nums'>
              {t('loaner.overdueBadge', { count: overdueCount })}
            </Badge>
          ) : null}
        </div>
      </div>
      <div className='flex flex-wrap gap-2'>
        <RegistryActionByIdButton
          {...buttonProps}
          actionId={ENTITY_ACTION_IDS.loanerVehicleWhoHad}
          variant='outline'
          className='min-h-11'
          icon={History}
          label={t('loaner.whoHad.title')}
        />
        <RegistryActionByIdButton
          {...buttonProps}
          actionId={ENTITY_ACTION_IDS.loanerVehicleAdd}
          variant='default'
          icon={Plus}
          label={t('loaner.addVehicle')}
        />
      </div>
    </div>
  )
}
