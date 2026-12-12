import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useUpdateOnlineBookingSettings, type OnlineBookingSettings } from '@/api/online-booking'
import { getErrorMessage } from '@/lib/error-utils'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { InfoHint } from '@/components/ui/info-hint'

type Props = { settings: OnlineBookingSettings; canManage: boolean }

/** Booking link state of every site: the switch is tenant-wide, the link belongs to one site. */
export function OnlineBookingSitesOverview({ settings, canManage }: Props) {
  const { t } = useTranslation(['settings'])
  const updateMutation = useUpdateOnlineBookingSettings()

  const handleCreateLink = async () => {
    try {
      await updateMutation.mutateAsync({ createLink: true })
      toast.success(t('settings:onlineBooking.sites.created'))
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('settings:onlineBooking.saveFailed')))
    }
  }

  return (
    <section className="space-y-3" data-testid="online-booking-sites">
      <div className="flex items-center gap-1">
        <h3 className="text-sm font-semibold">{t('settings:onlineBooking.sites.title')}</h3>
        <InfoHint label={t('settings:onlineBooking.sites.info')}>{t('settings:onlineBooking.sites.info')}</InfoHint>
      </div>
      <ul className="divide-y divide-border rounded-md border border-border">
        {settings.sites.map((site) => (
          <li
            key={site.siteId}
            data-testid={`online-booking-site-${site.siteId}`}
            className="flex flex-wrap items-center justify-between gap-2 p-3"
          >
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <span className="break-words text-sm font-medium">{site.name}</span>
              {site.isActive && (
                <Badge variant="outline" className="text-xs">
                  {t('settings:onlineBooking.sites.current')}
                </Badge>
              )}
              <Badge variant={site.publicSlug ? 'secondary' : 'outline'} className="text-xs">
                {site.publicSlug
                  ? t('settings:onlineBooking.sites.linkActive')
                  : t('settings:onlineBooking.sites.notSetUp')}
              </Badge>
            </div>
            {site.publicSlug ? (
              <code className="min-w-0 break-all text-xs text-muted-foreground">{`/book/${site.publicSlug}`}</code>
            ) : site.isActive ? (
              canManage && (
                <Button
                  type="button"
                  size="sm"
                  className="max-sm:min-h-11"
                  disabled={updateMutation.isPending}
                  onClick={() => void handleCreateLink()}
                >
                  {t('settings:onlineBooking.sites.createLink')}
                </Button>
              )
            ) : (
              <span className="text-xs text-muted-foreground">{t('settings:onlineBooking.sites.switchToSetUp')}</span>
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}
