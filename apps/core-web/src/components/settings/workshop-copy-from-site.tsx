import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { toastLeaveRecalc } from '@/components/settings/holiday-leave-recalc-toast'
import { useAuthSession } from '@/api/auth-session'
import { useMySites } from '@/api/sites'
import {
  type CopySiteSetupKind,
  useCopyHolidaysFromSite,
  useCopyOpeningHoursFromSite,
} from '@/api/workshop-site-copy'
import type { WorkshopSettingsResponse } from '@/api/workshop'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { InfoHint } from '@/components/ui/info-hint'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { getErrorMessage } from '@/lib/error-utils'

/** Source sites the admin may copy from: every other site the session can activate. */
function useCopySourceSites() {
  const session = useAuthSession()
  const sites = useMySites()
  const activeSiteId = session.data?.activeSiteId ?? null
  return (sites.data ?? []).filter((site) => site.id !== activeSiteId)
}

function useCopyAction(kind: CopySiteSetupKind, onHoursCopied?: (settings: WorkshopSettingsResponse) => void) {
  const { t } = useTranslation('settings')
  const hours = useCopyOpeningHoursFromSite()
  const holidays = useCopyHolidaysFromSite()
  const pending = kind === 'hours' ? hours.isPending : holidays.isPending

  const run = async (sourceSiteId: string, siteName: string): Promise<boolean> => {
    try {
      if (kind === 'hours') {
        const copied = await hours.mutateAsync(sourceSiteId)
        onHoursCopied?.(copied)
        toast.success(t('copyFromSite.toast.hoursCopied', { site: siteName }))
        toastLeaveRecalc(t, copied.leaveRecalc)
      } else {
        const result = await holidays.mutateAsync(sourceSiteId)
        toast.success(
          t('copyFromSite.toast.holidaysCopied', { copied: result.copied, skipped: result.skipped, site: siteName }),
        )
        toastLeaveRecalc(t, result)
      }
      return true
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('copyFromSite.toast.failed')))
      return false
    }
  }

  return { pending, run }
}

/** "Von Standort übernehmen" (AUT-2155): copies hours (incl. slot size) or holidays of another site into the active site. */
export function WorkshopCopyFromSite({
  kind,
  onHoursCopied,
}: {
  kind: CopySiteSetupKind
  /** Receives the copied settings so a form that shows them can reset. */
  onHoursCopied?: (settings: WorkshopSettingsResponse) => void
}) {
  const { t } = useTranslation('settings')
  const sources = useCopySourceSites()
  const { pending, run } = useCopyAction(kind, onHoursCopied)
  const [open, setOpen] = React.useState(false)
  const [sourceId, setSourceId] = React.useState('')

  if (sources.length === 0) return null

  const selected = sources.find((site) => site.id === sourceId)

  const handleConfirm = async () => {
    if (!selected) return
    if (await run(selected.id, selected.name)) {
      setOpen(false)
      setSourceId('')
    }
  }

  return (
    <>
      <Button type='button' variant='outline' className='max-sm:min-h-11' onClick={() => setOpen(true)}>
        {t('copyFromSite.button')}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent aria-describedby={undefined}>
          <DialogHeader>
            <div className='flex items-center gap-1'>
              <DialogTitle>
                {kind === 'hours' ? t('copyFromSite.hours.title') : t('copyFromSite.holidays.title')}
              </DialogTitle>
              <InfoHint label={t('copyFromSite.hintLabel')}>
                {kind === 'hours' ? t('copyFromSite.hours.effect') : t('copyFromSite.holidays.effect')}
              </InfoHint>
            </div>
          </DialogHeader>
          <div className='space-y-2'>
            <Label htmlFor={`copy-source-${kind}`}>{t('copyFromSite.sourceLabel')}</Label>
            <Select value={sourceId} onValueChange={setSourceId}>
              <SelectTrigger id={`copy-source-${kind}`} className='max-sm:min-h-11'>
                <SelectValue placeholder={t('copyFromSite.sourcePlaceholder')} />
              </SelectTrigger>
              <SelectContent>
                {sources.map((site) => (
                  <SelectItem key={site.id} value={site.id}>
                    {site.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <DialogFooter className='max-sm:[&_button]:min-h-11'>
            <Button type='button' variant='outline' onClick={() => setOpen(false)}>
              {t('copyFromSite.cancel')}
            </Button>
            <Button type='button' disabled={!selected || pending} onClick={() => void handleConfirm()}>
              {t('copyFromSite.confirm')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
