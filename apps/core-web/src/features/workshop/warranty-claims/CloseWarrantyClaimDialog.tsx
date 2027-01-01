import { useTranslation } from 'react-i18next'

import type { WarrantyClaim } from '@/api/types'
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
import { DisabledReason } from '@/components/ui/disabled-reason'
import { partialApproval, type DifferenceBearer } from './claim-billing'

type CloseWarrantyClaimDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  claim: WarrantyClaim
  /** The bearer chosen in the editor, saved or about to be. */
  bearer: DifferenceBearer | ''
  isClosing: boolean
  /** Resolves to whether the claim closed. */
  onConfirm: () => Promise<boolean>
}

/** A closed claim is read-only, so a partly approved one closes only with a bearer (AUT-4229). */
export function CloseWarrantyClaimDialog(props: CloseWarrantyClaimDialogProps) {
  const { open, onOpenChange, claim, bearer, isClosing, onConfirm } = props
  const { t } = useTranslation('workshop')
  const bearerMissing = partialApproval(claim) !== null && !bearer
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('warranty.editor.closeTitle')}</AlertDialogTitle>
          <AlertDialogDescription>{t('warranty.editor.closeDescription')}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={isClosing}>{t('warranty.editor.cancel')}</AlertDialogCancel>
          <AlertDialogAction
            disabled={isClosing || bearerMissing}
            aria-describedby={bearerMissing ? 'warranty-close-reason' : undefined}
            onClick={(event) => {
              event.preventDefault()
              void onConfirm().then((closed) => {
                if (closed) onOpenChange(false)
              })
            }}
          >
            {t('warranty.editor.closeClaim')}
          </AlertDialogAction>
        </AlertDialogFooter>
        {bearerMissing && (
          <DisabledReason
            id="warranty-close-reason"
            className="text-right"
            reason={t('warranty.editor.closeNeedsBearer')}
          />
        )}
      </AlertDialogContent>
    </AlertDialog>
  )
}
