import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { useUploadRepairOrderScan } from '@/api/workshop-repair-order'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { getErrorMessage } from '@/lib/error-utils'

const REASON_ID = 'repair-order-scan-reason'
const MAX_BYTES = 10 * 1024 * 1024

function scanBlocker(file: File | null, name: string): 'file' | 'size' | 'name' | null {
  if (!file) return 'file'
  if (file.size > MAX_BYTES) return 'size'
  return name.trim() ? null : 'name'
}

/** The signed paper comes back: the photo or scan and who signed it. */
export function RepairOrderScanDialog({
  orderId,
  documentId,
  signerName,
  onClose,
}: {
  orderId: string
  documentId: string
  signerName: string
  onClose: () => void
}) {
  const { t } = useTranslation('workshop')
  const upload = useUploadRepairOrderScan(orderId)
  const [file, setFile] = useState<File | null>(null)
  const [name, setName] = useState(signerName)
  const missing = scanBlocker(file, name)
  const reason = missing ? t(`repairOrder.scan.missing.${missing}`) : null

  async function save() {
    if (!file) return
    try {
      await upload.mutateAsync({ id: documentId, file, signedByName: name.trim() })
      toast.success(t('repairOrder.signed'))
      onClose()
    } catch (error) {
      toast.error(getErrorMessage(error, t('repairOrder.scanFailed')))
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-md" aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>{t('repairOrder.scan.title')}</DialogTitle>
        </DialogHeader>
        <div className="space-y-1">
          <Label htmlFor="repair-order-scan-file">{t('repairOrder.scan.file')} *</Label>
          <Input
            id="repair-order-scan-file"
            type="file"
            className="min-h-11"
            accept="application/pdf,image/jpeg,image/png"
            aria-required="true"
            onChange={(event) => setFile(event.target.files?.[0] ?? null)}
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor="repair-order-scan-name">{t('repairOrder.scan.signedByName')} *</Label>
          <Input
            id="repair-order-scan-name"
            className="min-h-11"
            maxLength={200}
            aria-required="true"
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </div>
        <DialogFooter className="gap-2">
          <Button variant="outline" className="min-h-11" onClick={onClose}>
            {t('repairOrder.cancel')}
          </Button>
          <div className="flex flex-col gap-1 sm:items-end">
            <Button
              className="min-h-11"
              disabled={Boolean(reason) || upload.isPending}
              aria-describedby={disabledReasonDescribedBy(REASON_ID, reason)}
              onClick={() => void save()}
            >
              {t('repairOrder.scan.save')}
            </Button>
            <DisabledReason id={REASON_ID} reason={reason} />
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
