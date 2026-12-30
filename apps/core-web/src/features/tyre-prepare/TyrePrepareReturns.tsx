import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'

import type { TyreShelfReturn } from '@/api/tyre-prepare'
import { useAccess } from '@/access/use-access'
import { Button } from '@/components/ui/button'
import { canPrepareTyreSet } from '@/features/actions/action-role-predicates'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { cn } from '@/lib/utils'

import { formatPrepareBin, shelfReturnKey } from './tyre-prepare-model'

type ReturnsProps = {
  entries: readonly TyreShelfReturn[]
  selectedKey: string | null
  onSelect: (key: string) => void
  onDone: (entry: TyreShelfReturn) => void
  pendingSetId: string | null
}

const REASON_KEYS = {
  CANCELLED: 'tyreStorage.prepare.returnCancelled',
  MOVED: 'tyreStorage.prepare.returnMoved',
  FINISHED: 'tyreStorage.prepare.returnFinished',
} as const

const LINK_CLASS = 'inline-flex min-h-11 items-center underline-offset-2 hover:underline'

/** Prepared wheels of cancelled or moved appointments, above the jobs of the day (AUT-4198). */
export function TyrePrepareReturns({ entries, selectedKey, onSelect, onDone, pendingSetId }: ReturnsProps) {
  const { t } = useTranslation('inventory')
  const canPrepare = canPrepareTyreSet(useAccess())
  if (entries.length === 0) return null

  return (
    <section className="space-y-2" data-testid="prepare-returns">
      <h2 className="text-lg font-semibold">{t('tyreStorage.prepare.returnTitle', { count: entries.length })}</h2>
      <ul className="grid grid-cols-1 gap-3 md:grid-cols-2">
        {entries.map((entry) => {
          const key = shelfReturnKey(entry)
          return (
            <li
              key={key}
              data-testid={`prepare-return-${entry.tyreSetId}`}
              aria-current={key === selectedKey ? 'true' : undefined}
              onFocusCapture={() => onSelect(key)}
              className={cn('flex flex-col gap-1 rounded-md border border-warning p-3', key === selectedKey && 'ring-2 ring-ring')}
            >
              <p className="text-2xl font-bold leading-tight">{formatPrepareBin(entry, t('shared.emDash'))}</p>
              <p className="text-sm">
                <span className="font-medium">{entry.plate ?? t('shared.emDash')}</span> ·{' '}
                <Link to={APP_ROUTE_PATHS.tyreStorageDetail.replace(':id', entry.tyreSetId)} className={LINK_CLASS}>
                  {entry.setLabel}
                </Link>
              </p>
              <p className="flex flex-wrap items-center gap-x-2 text-sm">
                <span className="font-medium">
                  {t(REASON_KEYS[entry.reason])}
                </span>
                <Link to={APP_ROUTE_PATHS.workshopOrderDetail.replace(':id', entry.workshopOrderId)} className={LINK_CLASS}>
                  {entry.orderNumber}
                </Link>
              </p>
              {canPrepare ? (
                <Button
                  type="button"
                  variant="outline"
                  disabled={pendingSetId === entry.tyreSetId}
                  data-action-id={ENTITY_ACTION_IDS.workshopTyrePrepareReturned}
                  className="min-h-11 w-full justify-center sm:w-auto sm:self-start"
                  onClick={() => onDone(entry)}
                >
                  {t('tyreStorage.prepare.returnDone')}
                </Button>
              ) : null}
            </li>
          )
        })}
      </ul>
    </section>
  )
}
