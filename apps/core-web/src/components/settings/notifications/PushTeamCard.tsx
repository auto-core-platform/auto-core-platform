import { useTranslation } from 'react-i18next'

import { PUSH_USER_EVENT_TYPES, usePushTeam } from '@/api/push'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { InfoHint } from '@/components/ui/info-hint'

/** Only the events the settings offer; the API may know more. */
function shownEvents(active: readonly string[]) {
  return PUSH_USER_EVENT_TYPES.filter((event) => active.includes(event))
}

/** OWNER/ADMIN: per person the role, whether a device is registered and which events apply. */
export function PushTeamCard() {
  const { t } = useTranslation('settings')
  const { data, isError } = usePushTeam()

  return (
    <Card>
      <CardHeader className="flex-row items-center gap-2 space-y-0">
        <CardTitle>{t('notifications.team.title')}</CardTitle>
        <InfoHint label={t('notifications.team.infoAria')}>{t('notifications.team.info')}</InfoHint>
      </CardHeader>
      <CardContent>
        {isError ? <p role="alert" className="text-sm text-destructive">{t('notifications.team.loadFailed')}</p> : null}
        {data && data.length === 0 ? <p className="text-sm text-muted-foreground">{t('notifications.team.empty')}</p> : null}
        {data && data.length > 0 ? (
          <ul className="divide-y" aria-label={t('notifications.team.title')}>
            {data.map((member) => (
              <li key={member.employeeId} className="grid gap-1 py-3 sm:grid-cols-[1fr_auto]">
                <div>
                  <p className="font-medium">{member.name}</p>
                  <p className="text-sm text-muted-foreground">{t(`notifications.roles.${member.role}`)}</p>
                </div>
                <div className="text-sm sm:text-right">
                  <p>{member.deviceRegistered ? t('notifications.team.deviceYes') : t('notifications.team.deviceNo')}</p>
                  <p className="text-muted-foreground">
                    {shownEvents(member.activeEvents).length > 0
                      ? shownEvents(member.activeEvents)
                          .map((event) => t(`notifications.events.${event}.label`))
                          .join(', ')
                      : t('notifications.team.noEvents')}
                    {' · '}
                    {member.source === 'PERSONAL' ? t('notifications.team.personal') : t('notifications.team.roleDefault')}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        ) : null}
      </CardContent>
    </Card>
  )
}
