import { useTranslation } from 'react-i18next'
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
import type { OtherBrandConfirm } from './use-other-brand-confirm'

/** `actionId` is the action that was refused: confirming runs it again. */
export function OtherBrandDialog({ brand, actionId }: { brand: OtherBrandConfirm; actionId: string }) {
  const { t } = useTranslation('finance')
  return (
    <AlertDialog open={brand.pending !== null} onOpenChange={(open) => !open && brand.close()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('otherBrand.title')}</AlertDialogTitle>
          <AlertDialogDescription className="break-words">{brand.pending?.message}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel className="min-h-11">{t('otherBrand.cancel')}</AlertDialogCancel>
          <AlertDialogAction className="min-h-11" data-action-id={actionId} onClick={() => brand.pending?.confirm()}>
            {t('otherBrand.confirm')}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
