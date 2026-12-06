import { useTranslation } from 'react-i18next'

import type { AdminSiteRecord } from '@/api/site-admin'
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
import { Button } from '@/components/ui/button'

type SiteActionsProps = {
  site: AdminSiteRecord
  onEdit: () => void
  onDeactivate: () => void
  onReactivate: () => void
}

export function SiteActions({ site, onEdit, onDeactivate, onReactivate }: SiteActionsProps) {
  const { t } = useTranslation('settings')

  return (
    <div className="mt-3 flex flex-wrap gap-2">
      <Button type="button" variant="outline" onClick={onEdit}>
        {t('sites.edit')}
      </Button>
      {site.is_active ? (
        <Button type="button" variant="outline" onClick={onDeactivate}>
          {t('sites.deactivate')}
        </Button>
      ) : (
        <Button type="button" variant="outline" onClick={onReactivate}>
          {t('sites.reactivate')}
        </Button>
      )}
    </div>
  )
}

type DeactivateSiteDialogProps = {
  siteName: string | undefined
  open: boolean
  onOpenChange: (open: boolean) => void
  onConfirm: () => void
}

export function DeactivateSiteDialog({ siteName, open, onOpenChange, onConfirm }: DeactivateSiteDialogProps) {
  const { t } = useTranslation('settings')

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('sites.deactivateDialog.title', { name: siteName })}</AlertDialogTitle>
          <AlertDialogDescription>{t('sites.deactivateDialog.description')}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t('sites.dialog.cancel')}</AlertDialogCancel>
          <AlertDialogAction onClick={onConfirm}>{t('sites.deactivateDialog.confirm')}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
