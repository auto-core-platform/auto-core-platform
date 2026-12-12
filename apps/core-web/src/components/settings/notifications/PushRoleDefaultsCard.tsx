import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import {
  PUSH_USER_EVENT_TYPES,
  usePushRoleDefaults,
  useUpdatePushRoleDefault,
  type PushRoleDefault,
  type PushUserEventType,
} from '@/api/push'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { InfoHint } from '@/components/ui/info-hint'
import { Label } from '@/components/ui/label'

/** OWNER/ADMIN: which events are on by default per role. People who never chose themselves inherit them. */
export function PushRoleDefaultsCard() {
  const { t } = useTranslation('settings')
  const { data, isError } = usePushRoleDefaults()
  const update = useUpdatePushRoleDefault()

  const toggle = async (entry: PushRoleDefault, event: PushUserEventType, checked: boolean) => {
    const enabledEvents = checked
      ? [...entry.enabledEvents, event]
      : entry.enabledEvents.filter((current) => current !== event)
    try {
      await update.mutateAsync({ role: entry.role, enabledEvents })
      toast.success(t('notifications.defaults.saved'))
    } catch {
      toast.error(t('notifications.defaults.saveFailed'))
    }
  }

  return (
    <Card>
      <CardHeader className="flex-row items-center gap-2 space-y-0">
        <CardTitle>{t('notifications.defaults.title')}</CardTitle>
        <InfoHint label={t('notifications.defaults.infoAria')}>{t('notifications.defaults.info')}</InfoHint>
      </CardHeader>
      <CardContent className="space-y-6">
        {isError ? <p role="alert" className="text-sm text-destructive">{t('notifications.defaults.loadFailed')}</p> : null}
        {data?.map((entry) => (
          <fieldset key={entry.role} className="space-y-1">
            <legend className="text-sm font-medium">{t(`notifications.roles.${entry.role}`)}</legend>
            {PUSH_USER_EVENT_TYPES.map((event) => (
              <Label key={event} className="flex min-h-11 cursor-pointer items-center gap-3 font-normal">
                <Checkbox
                  id={`push-default-${entry.role}-${event}`}
                  checked={entry.enabledEvents.includes(event)}
                  disabled={update.isPending}
                  onCheckedChange={(checked) => void toggle(entry, event, checked === true)}
                />
                {t(`notifications.events.${event}.label`)}
              </Label>
            ))}
          </fieldset>
        ))}
      </CardContent>
    </Card>
  )
}
