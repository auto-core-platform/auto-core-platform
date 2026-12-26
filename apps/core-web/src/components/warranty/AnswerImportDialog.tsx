import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { useImportWarrantyAnswers } from '@/api/warranty-brands'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { getErrorMessage } from '@/lib/error-utils'

type AnswerImportDialogProps = {
  open: boolean
  brandId: number
  onOpenChange: (open: boolean) => void
}

/** Reads the manufacturer's answer file and lists what it could not take over. */
export function AnswerImportDialog({ open, brandId, onOpenChange }: AnswerImportDialogProps) {
  const { t } = useTranslation('workshop')
  const importAnswers = useImportWarrantyAnswers()
  const result = importAnswers.data

  const read = async (file: File | undefined) => {
    if (!file) return
    try {
      await importAnswers.mutateAsync({ brandId, file })
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('warranty.brand.importFailed')))
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) importAnswers.reset()
        onOpenChange(next)
      }}
    >
      <DialogContent aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>{t('warranty.brand.importTitle')}</DialogTitle>
        </DialogHeader>
        <div className="space-y-1.5">
          <Label htmlFor="warranty-answer-file">{t('warranty.brand.importFile')}</Label>
          <Input
            id="warranty-answer-file"
            type="file"
            accept=".csv,text/csv,text/plain"
            className="min-h-11"
            disabled={importAnswers.isPending}
            onChange={(event) => {
              void read(event.target.files?.[0])
              event.target.value = ''
            }}
          />
        </div>
        {result && (
          <div role="status" className="space-y-2 text-sm">
            <p>{t('warranty.brand.importResult', { updated: result.updated, unchanged: result.unchanged })}</p>
            {result.unknown.length > 0 && (
              <p>{t('warranty.brand.importUnknown', { numbers: result.unknown.join(', ') })}</p>
            )}
            {result.skipped.map((entry) => (
              <p key={`${entry.number}-${entry.reason}`}>
                {entry.number}: {t(`warranty.brand.skipped.${entry.reason}`)}
              </p>
            ))}
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
