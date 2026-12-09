import { useTranslation } from 'react-i18next'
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
import { formatNumber } from '@/lib/format'
import type { ApprovalShortfall } from './stock-transfer-availability'

interface ApproveShortfallDialogProps {
  shortfalls: ApprovalShortfall[]
  open: boolean
  onOpenChange: (open: boolean) => void
  onApproveAnyway: () => void
  onApproveAvailable: () => void
}

/** Asks before approving more than the source site has available, and suggests the available quantity. */
export function ApproveShortfallDialog({
  shortfalls,
  open,
  onOpenChange,
  onApproveAnyway,
  onApproveAvailable,
}: ApproveShortfallDialogProps) {
  const { t } = useTranslation(['inventory'])
  const canApproveAvailable = shortfalls.every((entry) => entry.available > 0)

  const confirm = (action: () => void) => () => {
    onOpenChange(false)
    action()
  }

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('inventory:stockTransfers.detail.approveShortfall.title')}</AlertDialogTitle>
          <AlertDialogDescription>
            {t('inventory:stockTransfers.detail.approveShortfall.description')}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <ul className="space-y-1 text-sm">
          {shortfalls.map((entry) => (
            <li key={entry.line.id} className="break-words font-medium">
              {t('inventory:stockTransfers.detail.approveShortfall.line', {
                sku: entry.line.sku ?? entry.line.catalogItemId,
                available: formatNumber(entry.available),
                requested: formatNumber(entry.requested),
              })}
            </li>
          ))}
        </ul>
        <AlertDialogFooter>
          <AlertDialogCancel className="max-sm:min-h-11">
            {t('inventory:stockTransfers.detail.approveShortfall.back')}
          </AlertDialogCancel>
          <Button variant="outline" className="max-sm:min-h-11" onClick={confirm(onApproveAnyway)}>
            {t('inventory:stockTransfers.detail.approveShortfall.force')}
          </Button>
          {canApproveAvailable ? (
            <Button className="max-sm:min-h-11" onClick={confirm(onApproveAvailable)}>
              {t('inventory:stockTransfers.detail.approveShortfall.partial')}
            </Button>
          ) : null}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
