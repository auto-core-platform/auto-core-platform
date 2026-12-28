import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { useCheckInAddenda, type WorkshopCheckInAddendum } from '@/api/workshop-check-in'
import { Button } from '@/components/ui/button'
import { InfoHint } from '@/components/ui/info-hint'
import { createAddCheckInAddendumAction } from '@/features/actions/page-control-actions'
import { formatDateTime } from '@/lib/format'

import { CheckInAddendumDialog } from './CheckInAddendumDialog'
import { CheckInRegistryButton } from './CheckInRegistryButton'
import type { CheckInDamageType, CheckInZoneId } from './check-in-zones'

function AddendumItem({ addendum }: { addendum: WorkshopCheckInAddendum }) {
  const { t } = useTranslation('workshop')
  const damage =
    addendum.zone_id && addendum.damage_type
      ? `${t(`checkIn.zones.${addendum.zone_id as CheckInZoneId}`)} · ${t(`checkIn.damageTypes.${addendum.damage_type as CheckInDamageType}`)}`
      : null
  return (
    <li className="space-y-1 rounded-md border px-3 py-2" data-testid="check-in-addendum">
      <p className="text-sm text-muted-foreground">
        {formatDateTime(addendum.created_at)} · {addendum.created_by_name}
      </p>
      {damage && <p className="text-sm font-medium">{damage}</p>}
      <p className="whitespace-pre-wrap break-words text-sm">{addendum.text}</p>
      {addendum.photo_urls.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {addendum.photo_urls.map((url, index) => (
            <a key={url} href={url} target="_blank" rel="noreferrer">
              <img
                src={url}
                alt={t('checkIn.addendum.photoAlt', { number: index + 1 })}
                className="h-20 w-20 rounded-md border object-cover"
              />
            </a>
          ))}
        </div>
      )}
      <p className="text-sm text-muted-foreground">
        {addendum.signed_by_name
          ? t('checkIn.addendum.signedBy', { name: addendum.signed_by_name })
          : t('checkIn.addendum.unsigned')}
      </p>
    </li>
  )
}

function AddendumList({ orderId }: { orderId: string }) {
  const { t } = useTranslation('workshop')
  const { data, isError, refetch } = useCheckInAddenda(orderId)
  if (isError) {
    return (
      <div className="flex flex-wrap items-center gap-2" role="alert">
        <p className="text-sm text-destructive">{t('checkIn.addendum.loadFailed')}</p>
        <Button
          data-action-exempt="ui-state"
          type="button"
          variant="outline"
          className="min-h-11"
          onClick={() => void refetch()}
        >
          {t('checkIn.addendum.retry')}
        </Button>
      </div>
    )
  }
  if (!data) return null
  if (data.length === 0) return <p className="text-sm text-muted-foreground">{t('checkIn.addendum.empty')}</p>
  return (
    <ul className="space-y-2">
      {data.map((addendum) => (
        <AddendumItem key={addendum.id} addendum={addendum} />
      ))}
    </ul>
  )
}

/** Additions to the completed check-in (AUT-3916): listed, added, never changed. */
export function CheckInAddendumSection({ orderId, cancelled }: { orderId: string; cancelled: boolean }) {
  const { t } = useTranslation('workshop')
  const [open, setOpen] = useState(false)
  return (
    <section className="space-y-3 rounded-md border bg-card px-4 py-3" aria-labelledby="check-in-addenda-title" data-testid="check-in-addenda">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <h2 id="check-in-addenda-title" className="text-sm font-semibold">
            {t('checkIn.addendum.title')}
          </h2>
          <InfoHint label={t('checkIn.addendum.hintAria')}>{t('checkIn.addendum.recordNotice')}</InfoHint>
        </div>
        {!cancelled && (
          <CheckInRegistryButton
            createAction={createAddCheckInAddendumAction}
            recordId={orderId}
            enabled
            onRun={() => setOpen(true)}
            className="min-h-11"
            data-testid="check-in-addendum-add"
          />
        )}
      </div>
      <AddendumList orderId={orderId} />
      {open && <CheckInAddendumDialog orderId={orderId} onClose={() => setOpen(false)} />}
    </section>
  )
}
