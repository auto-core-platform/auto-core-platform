import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import {
  PUSH_USER_EVENT_TYPES,
  usePushPreferences,
  useUpdatePushPreferences,
  type PushPreferences,
  type PushUserEventType,
} from '@/api/push'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { InfoHint } from '@/components/ui/info-hint'
import { Label } from '@/components/ui/label'
import { PushEventRow } from './PushEventRow'
import { TimeField } from '@/components/ui/time-field'
import { cn } from '@/lib/utils'
import { minutesToTime, timeToMinutes } from '@/features/push/quiet-hours'

const DEFAULT_QUIET_START = '22:00'
const DEFAULT_QUIET_END = '06:00'

/** Which events send a push, and the quiet hours. Both blocks save at once and confirm with a toast. */
export function PushPreferencesCard() {
  const { t } = useTranslation('settings')
  const { data } = usePushPreferences()
  const update = useUpdatePushPreferences()
  const [quietOn, setQuietOn] = React.useState(false)
  const [start, setStart] = React.useState(DEFAULT_QUIET_START)
  const [end, setEnd] = React.useState(DEFAULT_QUIET_END)

  React.useEffect(() => {
    if (!data) return
    setQuietOn(data.quietStartMin !== null && data.quietEndMin !== null)
    setStart(minutesToTime(data.quietStartMin) || DEFAULT_QUIET_START)
    setEnd(minutesToTime(data.quietEndMin) || DEFAULT_QUIET_END)
  }, [data])

  const save = async (next: PushPreferences, success?: string, failure?: string) => {
    try {
      await update.mutateAsync(next)
      if (success) toast.success(success)
    } catch {
      toast.error(failure ?? t('notifications.events.saveFailed'))
    }
  }

  const toggleEvent = (event: PushUserEventType, checked: boolean) => {
    if (!data) return
    const enabledEvents = checked
      ? [...data.enabledEvents, event]
      : data.enabledEvents.filter((current) => current !== event)
    return save({ ...data, enabledEvents }, t('notifications.events.saved'))
  }

  const anyLocked = PUSH_USER_EVENT_TYPES.some((event) => !(data?.receivableEvents?.includes(event) ?? true))

  const startMin = timeToMinutes(start)
  const endMin = timeToMinutes(end)
  const sameTimes = startMin !== null && startMin === endMin

  const saveQuietHours = (on: boolean, from: string, to: string) => {
    const fromMin = timeToMinutes(from)
    const toMin = timeToMinutes(to)
    if (!data || (on && (fromMin === null || toMin === null || fromMin === toMin))) return
    return save(
      { ...data, quietStartMin: on ? fromMin : null, quietEndMin: on ? toMin : null },
      t('notifications.quietHours.saved'),
      t('notifications.quietHours.saveFailed'),
    )
  }

  const changeQuietOn = (on: boolean) => {
    setQuietOn(on)
    return saveQuietHours(on, start, end)
  }
  const changeStart = (time: string) => {
    setStart(time)
    return saveQuietHours(quietOn, time, end)
  }
  const changeEnd = (time: string) => {
    setEnd(time)
    return saveQuietHours(quietOn, start, time)
  }

  return (
    <>
      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <CardTitle>{t('notifications.events.title')}</CardTitle>
            <InfoHint label={t('notifications.infoLabel')}>{t('notifications.events.info')}</InfoHint>
          </div>
        </CardHeader>
        <CardContent className="space-y-2">
          {anyLocked ? <p className="text-sm text-muted-foreground">{t('notifications.events.notRecipient')}</p> : null}
          {PUSH_USER_EVENT_TYPES.map((event) => (
            <PushEventRow
              key={event}
              event={event}
              checked={data?.enabledEvents.includes(event) ?? false}
              receivable={data?.receivableEvents?.includes(event) ?? true}
              disabled={!data || update.isPending}
              onChange={(checked) => void toggleEvent(event, checked)}
            />
          ))}
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <CardTitle>{t('notifications.quietHours.title')}</CardTitle>
            <InfoHint label={t('notifications.infoLabel')}>{t('notifications.quietHours.info')}</InfoHint>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <Label className="flex min-h-11 cursor-pointer items-center gap-3 font-normal">
            <Checkbox
              id="push-quiet-hours"
              checked={quietOn}
              disabled={!data || update.isPending}
              onCheckedChange={(checked) => void changeQuietOn(checked === true)}
            />
            {t('notifications.quietHours.enabled')}
          </Label>
          {quietOn ? (
            <div className="flex flex-wrap items-end gap-3">
              <div className="grid gap-1">
                <Label htmlFor="push-quiet-start">{t('notifications.quietHours.from')}</Label>
                <TimeField
                  id="push-quiet-start"
                  value={start}
                  disabled={update.isPending}
                  onChange={(time) => void changeStart(time)}
                  className="min-h-11 w-28"
                />
              </div>
              <div className="grid gap-1">
                <Label htmlFor="push-quiet-end">{t('notifications.quietHours.to')}</Label>
                <TimeField
                  id="push-quiet-end"
                  value={end}
                  disabled={update.isPending}
                  invalid={sameTimes}
                  aria-describedby={sameTimes ? 'push-quiet-error' : undefined}
                  onChange={(time) => void changeEnd(time)}
                  className={cn('min-h-11 w-28', sameTimes && 'border-destructive')}
                />
              </div>
            </div>
          ) : null}
          {quietOn && sameTimes ? (
            <p id="push-quiet-error" role="alert" className="text-sm text-destructive">
              {t('notifications.quietHours.sameTimes')}
            </p>
          ) : null}
        </CardContent>
      </Card>
    </>
  )
}
