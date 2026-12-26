import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { useBulkLaborRate } from '@/api/labor'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { InfoHint } from '@/components/ui/info-hint'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { getErrorMessage } from '@/lib/error-utils'
import { formatCurrency } from '@/lib/format'
import { parseOperationNumber } from './operation-form'

/** Sets one hourly rate on all active operations of the current filter, with a count preview first. */
export function LaborBulkRateDialog({ open, search, categoryId, onClose }: { open: boolean; search: string; categoryId: string; onClose: () => void }) {
  const { t } = useTranslation('settings')
  const bulk = useBulkLaborRate()
  const { mutate, mutateAsync, reset, data: preview } = bulk
  const [rateInput, setRateInput] = React.useState('')
  const rate = parseOperationNumber(rateInput)
  const validRate = rate !== null && rate > 0 ? rate : null

  React.useEffect(() => {
    if (open) {
      setRateInput('')
      reset()
    }
  }, [open, reset])

  React.useEffect(() => {
    if (open && validRate !== null) {
      mutate({ hourlyRate: validRate, search: search || undefined, categoryId: categoryId || undefined, dryRun: true })
    }
  }, [open, validRate, search, categoryId, mutate])

  const apply = async () => {
    if (validRate === null) return
    try {
      const result = await mutateAsync({ hourlyRate: validRate, search: search || undefined, categoryId: categoryId || undefined, dryRun: false })
      toast.success(t('labor.workValues.bulk.applied'), {
        description: result.skippedFixedPriceCount > 0 ? t('labor.workValues.bulk.skippedFixed', { count: result.skippedFixedPriceCount }) : undefined,
      })
      onClose()
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('labor.workValues.toast.bulkFailed')))
    }
  }

  const showPreview = validRate !== null && preview?.applied === false
  return (
    <Dialog open={open} onOpenChange={(next) => (next ? undefined : onClose())}>
      <DialogContent fullScreenOnPhone className="sm:max-w-[420px]">
        <DialogHeader>
          <div className="flex items-center gap-2">
            <DialogTitle>{t('labor.workValues.bulk.title')}</DialogTitle>
            <InfoHint label={t('labor.workValues.bulk.noteAria')}>{t('labor.workValues.bulk.note')}</InfoHint>
          </div>
        </DialogHeader>
        <div className="space-y-1">
          <Label htmlFor="labor-bulk-rate">{t('labor.workValues.bulk.rate')}</Label>
          <Input id="labor-bulk-rate" inputMode="decimal" value={rateInput} onChange={(event) => setRateInput(event.target.value)} />
          {rateInput !== '' && validRate === null ? (
            <p role="alert" className="text-sm text-destructive">
              {t('labor.workValues.errors.rate')}
            </p>
          ) : null}
        </div>
        <p className="min-h-6 text-sm" data-testid="labor-bulk-preview" aria-live="polite">
          {showPreview ? t('labor.workValues.bulk.preview', { count: preview.count, changed: preview.changedCount, rate: formatCurrency(validRate) }) : ''}
          {showPreview && preview.skippedFixedPriceCount > 0 ? (
            <span className="block text-muted-foreground">{t('labor.workValues.bulk.skippedFixed', { count: preview.skippedFixedPriceCount })}</span>
          ) : null}
        </p>
        <DialogFooter className="max-sm:gap-2">
          <Button type="button" variant="outline" onClick={onClose}>
            {t('labor.workValues.cancel')}
          </Button>
          <Button type="button" onClick={() => void apply()} disabled={!showPreview || preview.changedCount === 0 || bulk.isPending}>
            {t('labor.workValues.bulk.apply')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
