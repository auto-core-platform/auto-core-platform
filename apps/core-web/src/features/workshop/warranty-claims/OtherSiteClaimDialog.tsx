import { useTranslation } from 'react-i18next'
import type { WarrantyClaimOverviewRow } from '@/api/warranty-claim-overview'
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'

export function OtherSiteClaimDialog({
  row,
  pending,
  onConfirm,
  onCancel,
}: {
  row: WarrantyClaimOverviewRow | null
  pending: boolean
  onConfirm: (row: WarrantyClaimOverviewRow) => void
  onCancel: () => void
}) {
  const { t } = useTranslation('workshop')
  return (
    <AlertDialog open={row !== null} onOpenChange={(open) => !open && onCancel()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('warrantyOverview.switchSite.title')}</AlertDialogTitle>
          <AlertDialogDescription>
            {t('warrantyOverview.switchSite.message', {
              orderNumber: row?.orderNumber ?? '',
              site: row?.siteName ?? '',
            })}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter className="max-sm:gap-2">
          <AlertDialogCancel className="max-sm:min-h-11">{t('warrantyOverview.switchSite.cancel')}</AlertDialogCancel>
          <Button className="max-sm:min-h-11" disabled={pending || !row} onClick={() => row && onConfirm(row)}>
            {t('warrantyOverview.switchSite.confirm')}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
