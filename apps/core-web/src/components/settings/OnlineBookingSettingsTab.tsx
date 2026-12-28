import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { Copy, ExternalLink, Pencil, Plus } from 'lucide-react'
import { toast } from 'sonner'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import {
  useAppointmentTypes,
  useOnlineBookingSettings,
  useUpdateAppointmentType,
  useUpdateOnlineBookingSettings,
  type AppointmentType,
} from '@/api/online-booking'
import { finalizeBookingSlug, slugifyBookingSlug } from '@/lib/booking-slug'
import { getErrorMessage } from '@/lib/error-utils'
import { Alert, AlertDescription } from '@/components/ui/alert'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Badge } from '@/components/ui/badge'
import { Button, buttonVariants } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { Checkbox } from '@/components/ui/checkbox'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { Empty, EmptyDescription } from '@/components/ui/empty'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { InfoHint } from '@/components/ui/info-hint'
import { OnlineBookingSitesOverview } from './OnlineBookingSitesOverview'
import { OnlineBookingRulesCard } from './OnlineBookingRulesCard'
import { BookingRetentionCard } from './BookingRetentionCard'
import { BookingPrivacyUrlCard } from './BookingPrivacyUrlCard'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { AppointmentTypeDialog } from './AppointmentTypeDialog'
import { customerDurationMinutes } from './appointment-type-duration'
import { SettingsLoadFailedState, SettingsTabLoadingState } from './settings-tab-shared'

function BookingLinkCard({
  slug,
  siteName,
  canManage,
}: {
  slug: string | null
  siteName: string | null
  canManage: boolean
}) {
  const { t } = useTranslation(['settings', 'common'])
  const updateMutation = useUpdateOnlineBookingSettings()
  const [draft, setDraft] = React.useState(slug ?? '')
  const [fieldError, setFieldError] = React.useState<string | null>(null)
  const [confirmOpen, setConfirmOpen] = React.useState(false)
  React.useEffect(() => setDraft(slug ?? ''), [slug])
  const link = slug ? `${window.location.origin}/book/${slug}` : null

  const handleCopy = async () => {
    if (!link) return
    try {
      await navigator.clipboard.writeText(link)
      toast.success(t('settings:onlineBooking.link.copied'))
    } catch {
      toast.error(t('settings:onlineBooking.link.copyFailed'))
    }
  }

  const finalSlug = finalizeBookingSlug(draft)
  const previewLink = finalSlug.length >= 3 ? `${window.location.origin}/book/${finalSlug}` : null
  const isChange = finalSlug !== (slug ?? '')
  const slugReason = finalSlug.length < 3 ? t('settings:onlineBooking.link.slugTooShort') : null

  const saveSlug = async () => {
    setConfirmOpen(false)
    setFieldError(null)
    try {
      await updateMutation.mutateAsync({ publicSlug: finalSlug })
      toast.success(t('settings:onlineBooking.link.saved', { slug: finalSlug }))
    } catch (error: unknown) {
      setFieldError(getErrorMessage(error, t('settings:onlineBooking.saveFailed')))
    }
  }

  const handleSaveSlug = () => {
    if (slug) {
      setConfirmOpen(true)
      return
    }
    void saveSlug()
  }

  return (
    <section className="space-y-3" data-testid="online-booking-link">
      <div className="flex items-center gap-1">
        <h3 className="text-sm font-semibold">
          {siteName
            ? t('settings:onlineBooking.link.titleSite', { site: siteName })
            : t('settings:onlineBooking.link.title')}
        </h3>
        <InfoHint label={t('settings:onlineBooking.link.info')}>{t('settings:onlineBooking.link.info')}</InfoHint>
      </div>
      {link && (
      <div className="flex flex-wrap items-center gap-2">
        <code
          data-testid="online-booking-link-value"
          className="min-w-0 flex-1 break-all rounded-md border border-border bg-muted px-3 py-2 text-sm"
        >
          {link}
        </code>
        <Button type="button" variant="outline" className="max-sm:min-h-11" onClick={handleCopy}>
          <Copy className="mr-2 h-4 w-4" />
          {t('settings:onlineBooking.link.copy')}
        </Button>
        <Button type="button" variant="outline" className="max-sm:min-h-11" asChild>
          <a href={link} target="_blank" rel="noopener noreferrer" data-testid="online-booking-link-open">
            <ExternalLink className="mr-2 h-4 w-4" aria-hidden="true" />
            {t('settings:onlineBooking.link.open')}
          </a>
        </Button>
      </div>
      )}
      {canManage && (
        <div className="flex flex-wrap items-end gap-2">
          <div className="min-w-0 flex-1 space-y-1.5">
            <Label htmlFor="online-booking-slug">{t('settings:onlineBooking.link.slug')}</Label>
            <Input
              id="online-booking-slug"
              value={draft}
              maxLength={48}
              className="max-sm:min-h-11"
              aria-invalid={fieldError ? true : undefined}
              aria-describedby="online-booking-slug-help"
              onChange={(e) => {
                setFieldError(null)
                setDraft(slugifyBookingSlug(e.target.value))
              }}
            />
            <p id="online-booking-slug-help" className="text-xs text-muted-foreground">
              {t('settings:onlineBooking.link.slugHelp')}
            </p>
            {isChange && previewLink && (
              <p className="break-all text-xs" data-testid="online-booking-link-preview">
                {t('settings:onlineBooking.link.preview')} <code>{previewLink}</code>
              </p>
            )}
            {fieldError && (
              <p role="alert" className="text-sm text-destructive" data-testid="online-booking-slug-error">
                {fieldError}
              </p>
            )}
          </div>
          <div className="flex flex-col items-end gap-1">
            <Button
              type="button"
              className="max-sm:min-h-11"
              disabled={updateMutation.isPending || !isChange || finalSlug.length < 3}
              aria-describedby={disabledReasonDescribedBy('online-booking-slug-reason', slugReason)}
              onClick={handleSaveSlug}
            >
              {t('settings:onlineBooking.link.save')}
            </Button>
            <DisabledReason id="online-booking-slug-reason" reason={slugReason} className="break-words text-right" />
          </div>
        </div>
      )}
      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent data-testid="online-booking-slug-dialog">
          <AlertDialogHeader>
            <AlertDialogTitle>{t('settings:onlineBooking.link.changeTitle')}</AlertDialogTitle>
            <AlertDialogDescription>{t('settings:onlineBooking.link.changeBody')}</AlertDialogDescription>
            {previewLink && (
              <p className="break-all text-sm" data-testid="online-booking-slug-dialog-preview">
                {t('settings:onlineBooking.link.preview')} <code>{previewLink}</code>
              </p>
            )}
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="max-sm:min-h-11">{t('common:actions.cancel')}</AlertDialogCancel>
            <AlertDialogAction className="max-sm:min-h-11" onClick={() => void saveSlug()}>
              {t('settings:onlineBooking.link.changeConfirm')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  )
}

function AppointmentTypesCard({ slotMinutes }: { slotMinutes: number | null }) {
  const { t } = useTranslation(['settings'])
  const canManage = can(useAccess(), 'online_booking.appointment_type.manage')
  const { data: types = [], isLoading, isError, refetch } = useAppointmentTypes()
  const updateMutation = useUpdateAppointmentType()
  const [dialogOpen, setDialogOpen] = React.useState(false)
  const [editing, setEditing] = React.useState<AppointmentType | null>(null)

  const handleActiveToggle = async (type: AppointmentType) => {
    try {
      await updateMutation.mutateAsync({ id: type.id, data: { isActive: !type.isActive } })
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('settings:onlineBooking.saveFailed')))
    }
  }

  return (
    <section className="space-y-3" data-testid="online-booking-types">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1">
          <h3 className="text-sm font-semibold">{t('settings:onlineBooking.types.title')}</h3>
          <InfoHint label={t('settings:onlineBooking.types.info')}>{t('settings:onlineBooking.types.info')}</InfoHint>
        </div>
        {canManage && (
          <Button
            type="button"
            className="max-sm:min-h-11"
            onClick={() => {
              setEditing(null)
              setDialogOpen(true)
            }}
          >
            <Plus className="mr-2 h-4 w-4" />
            {t('settings:onlineBooking.types.add')}
          </Button>
        )}
      </div>
      {isLoading ? (
        <SettingsTabLoadingState className="py-6" />
      ) : isError ? (
        <SettingsLoadFailedState message={t('settings:onlineBooking.loadFailed')} onRetry={() => void refetch()} />
      ) : types.length === 0 ? (
        <Empty className="py-6">
          <EmptyDescription>{t('settings:onlineBooking.types.empty')}</EmptyDescription>
        </Empty>
      ) : (
        <ul className="divide-y divide-border rounded-md border border-border">
          {types.map((type) => {
            const customerMinutes = customerDurationMinutes(type.defaultDurationMinutes, slotMinutes)
            return (
            <li key={type.id} className="flex flex-wrap items-center justify-between gap-3 p-3">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="break-words text-sm font-medium">{type.name}</span>
                  <Badge variant="secondary" className="text-xs">
                    {t('settings:onlineBooking.types.minutes', { count: type.defaultDurationMinutes })}
                  </Badge>
                  {customerMinutes !== type.defaultDurationMinutes && (
                    <Badge variant="outline" className="text-xs">
                      {t('settings:onlineBooking.types.customerBadge', { count: customerMinutes })}
                    </Badge>
                  )}
                  {type.isOnlineBookable && (
                    <Badge variant="outline" className="text-xs">
                      {t('settings:onlineBooking.types.bookableBadge')}
                    </Badge>
                  )}
                  {!type.isActive && (
                    <Badge variant="outline" className="text-xs text-muted-foreground">
                      {t('settings:onlineBooking.types.inactiveBadge')}
                    </Badge>
                  )}
                </div>
              </div>
              {canManage && (
                <div className="flex items-center gap-1">
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="max-sm:min-h-11 max-sm:min-w-11"
                    aria-label={t('settings:onlineBooking.types.edit')}
                    onClick={() => {
                      setEditing(type)
                      setDialogOpen(true)
                    }}
                  >
                    <Pencil className="h-4 w-4" />
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="max-sm:min-h-11"
                    disabled={updateMutation.isPending}
                    onClick={() => handleActiveToggle(type)}
                  >
                    {type.isActive
                      ? t('settings:onlineBooking.types.deactivate')
                      : t('settings:onlineBooking.types.activate')}
                  </Button>
                </div>
              )}
            </li>
            )
          })}
        </ul>
      )}
      <AppointmentTypeDialog open={dialogOpen} onOpenChange={setDialogOpen} editing={editing} slotMinutes={slotMinutes} />
    </section>
  )
}

/** Switched off, the navigation entry is gone; decided requests and their Sperrvermerk stay reachable here. */
function DecidedRequestsLink({ bookingOn }: { bookingOn: boolean }) {
  const { t } = useTranslation(['settings'])
  const access = useAccess()
  if (bookingOn || !can(access, 'online_booking.request.read')) return null
  return (
    <Button asChild variant="outline" className="max-sm:min-h-11">
      <Link to={`${APP_ROUTE_PATHS.workshopBookingRequests}?tab=done`}>{t('settings:onlineBooking.decidedRequests')}</Link>
    </Button>
  )
}

export function OnlineBookingSettingsTab() {
  const { t } = useTranslation(['settings', 'common'])
  const access = useAccess()
  const canManage = can(access, 'online_booking.settings.manage')
  const { data: settings, isLoading, isError, refetch } = useOnlineBookingSettings()
  const updateMutation = useUpdateOnlineBookingSettings()
  const [confirmOffOpen, setConfirmOffOpen] = React.useState(false)

  const handleToggle = async (enabled: boolean) => {
    if (!enabled && ((settings?.openRequestCount ?? 0) > 0 || (settings?.sites.length ?? 0) > 1)) {
      setConfirmOffOpen(true)
      return
    }
    await saveEnabled(enabled)
  }

  const saveEnabled = async (enabled: boolean) => {
    try {
      const cancelled = enabled ? 0 : (settings?.openRequestCount ?? 0)
      await updateMutation.mutateAsync({ enabled })
      const message = enabled
        ? t('settings:onlineBooking.turnedOn')
        : cancelled > 0
          ? t('settings:onlineBooking.turnedOffCancelled', { count: cancelled })
          : t('settings:onlineBooking.turnedOff')
      // One id: the latest result replaces the previous toast instead of stacking behind it.
      toast.success(message, { id: 'online-booking-enabled' })
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('settings:onlineBooking.saveFailed')))
    }
  }

  if (isLoading) {
    return <SettingsTabLoadingState className="py-12" />
  }
  if (isError || !settings) {
    return <SettingsLoadFailedState message={t('settings:onlineBooking.loadFailed')} onRetry={() => void refetch()} />
  }

  return (
    <div className="space-y-6 rounded-lg border border-border bg-card p-4 shadow-sm sm:p-6">
      <div className="flex min-h-11 items-center gap-3">
        <Checkbox
          id="online-booking-enabled"
          checked={settings.enabled}
          disabled={!canManage || updateMutation.isPending}
          onCheckedChange={(value) => void handleToggle(value === true)}
          className="h-5 w-5"
        />
        <Label htmlFor="online-booking-enabled">{t('settings:onlineBooking.enabled')}</Label>
        <span className="text-xs text-muted-foreground">{t('settings:onlineBooking.allSites')}</span>
        <InfoHint label={t('settings:onlineBooking.enabledHint')}>{t('settings:onlineBooking.enabledHint')}</InfoHint>
      </div>
      {!settings.emailDeliveryAvailable && (
        <Alert data-testid="online-booking-email-off">
          <AlertDescription className="flex items-center gap-1">
            {t('settings:onlineBooking.emailOff')}
            <InfoHint label={t('settings:onlineBooking.emailOffHint')}>
              {t('settings:onlineBooking.emailOffHint')}
            </InfoHint>
          </AlertDescription>
        </Alert>
      )}
      <AlertDialog open={confirmOffOpen} onOpenChange={setConfirmOffOpen}>
        <AlertDialogContent data-testid="online-booking-disable-dialog">
          <AlertDialogHeader>
            <AlertDialogTitle>{t('settings:onlineBooking.disableTitle')}</AlertDialogTitle>
            <AlertDialogDescription>
              {t('settings:onlineBooking.disableSites', {
                sites: settings.sites.map((site) => site.name).join(', '),
              })}
              {settings.openRequestCount > 0 && (
                <>
                  {' '}
                  {t('settings:onlineBooking.disableBody', { count: settings.openRequestCount })}
                </>
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="max-sm:min-h-11">{t('common:actions.cancel')}</AlertDialogCancel>
            <AlertDialogAction
              className={cn('max-sm:min-h-11', settings.openRequestCount > 0 && buttonVariants({ variant: 'destructive' }))}
              onClick={() => void saveEnabled(false)}
            >
              {settings.openRequestCount > 0
                ? t('settings:onlineBooking.disableConfirm')
                : t('settings:onlineBooking.disableConfirmPlain')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      {settings.enabled && (
        <>
          <OnlineBookingSitesOverview settings={settings} canManage={canManage} />
          {(settings.publicSlug || canManage) && (
            <BookingLinkCard slug={settings.publicSlug} siteName={settings.siteName} canManage={canManage} />
          )}
          {settings.rules && (
            <>
              <OnlineBookingRulesCard rules={settings.rules} canManage={canManage} />
              <BookingPrivacyUrlCard url={settings.privacyNoticeUrl} canManage={canManage} />
            </>
          )}
          <AppointmentTypesCard slotMinutes={settings.slotMinutes} />
        </>
      )}
      <DecidedRequestsLink bookingOn={settings.enabled} />
      <BookingRetentionCard canManage={canManage} />
    </div>
  )
}
