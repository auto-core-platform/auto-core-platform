import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { Check } from 'lucide-react'

import type { TyrePrepareItem } from '@/api/tyre-prepare'
import { StatusBadge } from '@/components/status/StatusBadge'
import { Button } from '@/components/ui/button'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { prepareOwnerNotice } from '@/features/tyre-storage/tyre-owner'
import { TyreOwnerWarning } from '@/features/tyre-storage/TyreOwnerWarning'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { formatTimeInZone } from '@/lib/format'
import { DEFAULT_TIME_ZONE } from '@/lib/i18n/constants'
import { cn } from '@/lib/utils'

import { formatPrepareBin, prepareRowKey } from './tyre-prepare-model'
import { TyrePrepareSetChoice, type TyrePrepareSetAssign } from './TyrePrepareSetChoice'
import { TyrePrepareSetIdentity } from './TyrePrepareSetIdentity'

export function TyrePrepareCondition({ item }: { item: TyrePrepareItem }) {
  const { t } = useTranslation('inventory')
  return (
    <>
      {item.worstStatus === 'URGENT' || item.worstStatus === 'RECOMMENDED' ? (
        <StatusBadge status={item.worstStatus} label={t(`tyreStorage.list.due.urgency.${item.worstStatus}`)} />
      ) : null}
      {item.dotWarning ? <StatusBadge status="RECOMMENDED" label={t('tyreStorage.prepare.dotWarning')} /> : null}
    </>
  )
}

type RowProps = {
  item: TyrePrepareItem
  setChoice: TyrePrepareSetAssign
  selected: boolean
  onSelect: (key: string) => void
  onToggle: (item: TyrePrepareItem) => void
}

/** One job: a card on the phone, two columns on a tablet. The Regal · Fach is the largest text. */
export function TyrePrepareRow({ item, setChoice, selected, onSelect, onToggle }: RowProps) {
  const { t } = useTranslation('inventory')
  const emDash = t('shared.emDash')
  const key = prepareRowKey(item)
  const time = formatTimeInZone(item.scheduledStartAt, DEFAULT_TIME_ZONE) ?? emDash

  return (
    <li
      data-testid={`prepare-row-${key}`}
      aria-current={selected ? 'true' : undefined}
      onFocusCapture={() => onSelect(key)}
      className={cn(
        'flex flex-col gap-2 rounded-md border p-3',
        item.prepared && 'bg-muted/50 text-muted-foreground',
        selected && 'ring-2 ring-ring',
      )}
    >
      <p className="flex items-center gap-2 text-2xl font-bold leading-tight">
        {formatPrepareBin(item, emDash)}
        {item.prepared ? (
          <>
            <Check className="size-5 text-success" aria-hidden />
            <span className="sr-only">{t('tyreStorage.prepare.prepared')}</span>
          </>
        ) : null}
      </p>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
        <span className="font-medium">{time}</span>
        {item.bayName ? <span>{item.bayName}</span> : null}
        <Link
          to={APP_ROUTE_PATHS.workshopOrderDetail.replace(':id', item.workshopOrderId)}
          className="inline-flex min-h-11 items-center underline-offset-2 hover:underline"
        >
          {item.orderNumber}
        </Link>
      </div>
      <p className="text-sm">
        <span className="font-medium">{item.plate ?? emDash}</span>
        {item.customerName ? <> · {item.customerName}</> : null}
      </p>
      <p className="line-clamp-2 text-sm font-medium">{item.occasion ?? t('tyreStorage.prepare.noOccasion')}</p>
      <p className="text-sm">
        {item.setLabel}
        <TyrePrepareSetIdentity item={item} />
      </p>
      <TyreOwnerWarning notice={prepareOwnerNotice(item.otherOwner)} />
      <TyrePrepareSetChoice item={item} choice={setChoice} />
      <div className="flex flex-wrap items-center gap-2">
        <TyrePrepareCondition item={item} />
      </div>
      <Button
        type="button"
        variant={item.prepared ? 'ghost' : 'outline'}
        // A tick still saving has no preparedAt yet, so it cannot be undone.
        disabled={item.prepared && !item.preparedAt}
        data-action-id={item.prepared ? ENTITY_ACTION_IDS.workshopTyrePrepareUnmark : ENTITY_ACTION_IDS.workshopTyrePrepareMark}
        className="min-h-11 w-full justify-center sm:w-auto sm:self-start"
        onClick={() => onToggle(item)}
      >
        {item.prepared ? t('tyreStorage.prepare.undoPrepared') : t('tyreStorage.prepare.markPrepared')}
      </Button>
    </li>
  )
}
