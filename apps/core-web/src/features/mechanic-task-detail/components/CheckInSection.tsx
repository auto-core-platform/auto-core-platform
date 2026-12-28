import { useState } from 'react'
import { ChevronDown } from 'lucide-react'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { useMechanicCheckIn, type MechanicCheckIn } from '@/api/mechanic'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import type { CheckInDamageType, CheckInZoneId } from '@/features/workshop/check-in/check-in-zones'
import { formatOdometerKm } from '@/lib/format'

type Damage = MechanicCheckIn['damages'][number]

function summary(checkIn: MechanicCheckIn, t: TFunction<'workshop'>): string {
  return [
    ...checkIn.warningLights,
    t('orderHeader.facts.damages', { count: checkIn.damages.length }),
    t('orderHeader.facts.keys', { count: checkIn.keyCount }),
  ].join(', ')
}

/** AUT-3936: one line with what was recorded at check-in; one tap shows damage and photos, read only. */
export function CheckInSection({ taskId }: { taskId: string }) {
  const { t } = useTranslation('workshop')
  const [open, setOpen] = useState(false)
  const query = useMechanicCheckIn(taskId)

  if (query.data) {
    // Photo links are short-lived, so opening the section reads them again.
    const toggle = (next: boolean) => {
      setOpen(next)
      if (next) void query.refetch()
    }
    return (
      <Collapsible open={open} onOpenChange={toggle} className="rounded-xl border bg-card p-3">
        <CollapsibleTrigger asChild>
          <Button
            variant="ghost"
            className="h-auto min-h-11 w-full justify-between gap-3 whitespace-normal text-left"
            data-action-exempt="ui-state"
          >
            <span className="min-w-0 break-words">
              {t('mechanic.taskDetail.checkIn.line', { summary: summary(query.data, t) })}
            </span>
            <ChevronDown className={open ? 'h-4 w-4 shrink-0 rotate-180' : 'h-4 w-4 shrink-0'} aria-hidden="true" />
          </Button>
        </CollapsibleTrigger>
        <CollapsibleContent className="space-y-4 px-4 pb-1 pt-3">
          <Facts checkIn={query.data} />
          <Damages damages={query.data.damages} />
        </CollapsibleContent>
      </Collapsible>
    )
  }
  if (query.isError) {
    return (
      <div role="alert" className="flex flex-wrap items-center gap-3 text-sm">
        <span>{t('mechanic.taskDetail.checkIn.loadFailed')}</span>
        <Button
          variant="outline"
          className="min-h-11"
          data-action-exempt="ui-state"
          onClick={() => void query.refetch()}
        >
          {t('mechanic.taskDetail.checkIn.retry')}
        </Button>
      </div>
    )
  }
  return null
}

function Facts({ checkIn }: { checkIn: MechanicCheckIn }) {
  const { t } = useTranslation('workshop')
  const rows = [
    [
      'odometer',
      checkIn.odometer === null
        ? t('mechanic.taskDetail.checkIn.odometerUnreadable')
        : formatOdometerKm(checkIn.odometer),
    ],
    [
      'warningLights',
      checkIn.warningLights.join(', ') || t('mechanic.taskDetail.checkIn.noWarningLights'),
    ],
    ['keys', String(checkIn.keyCount)],
  ] as const

  return (
    <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3">
      {rows.map(([key, value]) => (
        <div key={key}>
          <dt className="text-xs text-muted-foreground uppercase tracking-wide">
            {t(`mechanic.taskDetail.checkIn.${key}`)}
          </dt>
          <dd className="font-medium break-words">{value}</dd>
        </div>
      ))}
    </dl>
  )
}

function Damages({ damages }: { damages: Damage[] }) {
  const { t } = useTranslation('workshop')

  return (
    <div>
      <h3 className="mb-2 text-sm font-semibold">{t('mechanic.taskDetail.checkIn.damages')}</h3>
      {damages.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t('mechanic.taskDetail.checkIn.noDamages')}</p>
      ) : (
        <ul className="divide-y">
          {damages.map((damage) => (
            <DamageRow key={damage.id} damage={damage} />
          ))}
        </ul>
      )}
    </div>
  )
}

function DamageRow({ damage }: { damage: Damage }) {
  const { t } = useTranslation('workshop')
  const zone = t(`checkIn.zones.${damage.zoneId as CheckInZoneId}`)

  return (
    <li className="space-y-2 py-2 text-sm">
      <p className="break-words">
        <span className="font-medium">{zone}</span>
        {' · '}
        {t(`checkIn.damageTypes.${damage.type as CheckInDamageType}`)}
        {damage.note ? ` — ${damage.note}` : ''}
      </p>
      {damage.photoUrls.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {damage.photoUrls.map((url, index) => (
            <a key={url} href={url} target="_blank" rel="noreferrer" className="rounded-md">
              <img
                src={url}
                alt={t('mechanic.taskDetail.checkIn.photo', { number: index + 1, zone })}
                className="h-24 w-24 rounded-md border object-cover"
              />
            </a>
          ))}
        </div>
      )}
    </li>
  )
}
