import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { MAX_LABEL_COPIES, parseLabelCopies } from './label-copies'
import { StockLabelSheet, type StockLabel } from './StockLabelSheet'
import { code128Bars } from '@/lib/code128'

type PrintLabelDialogProps = {
  label: StockLabel
  defaultCopies?: number
  onClose: () => void
  /** Extra field above the count, e.g. the storage bin of a part. */
  children?: React.ReactNode
}

/** Mounted only while open, so every opening starts with the preset count. */
export function PrintLabelDialog({ label, defaultCopies = 1, onClose, children }: PrintLabelDialogProps) {
  const { t } = useTranslation('inventory')
  React.useEffect(() => {
    void ensureNamespaceLoaded('inventory')
  }, [])
  const [copiesText, setCopiesText] = React.useState(String(defaultCopies))
  const copies = parseLabelCopies(copiesText)
  const reason = copies === null ? t('labels.countReason', { max: MAX_LABEL_COPIES }) : null

  const print = (event: React.FormEvent) => {
    event.preventDefault()
    if (copies !== null) window.print()
  }

  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent className="sm:max-w-[425px]" aria-describedby={undefined}>
        <form onSubmit={print} noValidate>
          <DialogHeader>
            <DialogTitle>{t('labels.title')}</DialogTitle>
          </DialogHeader>
          <div className="grid gap-4 py-4">
            <div className="min-w-0 rounded-md border bg-muted/40 p-3 text-sm [overflow-wrap:anywhere]">
              <p className="font-mono font-semibold">{label.code}</p>
              <p>{label.name}</p>
              {label.binCode ? <p className="font-mono">{label.binCode}</p> : null}
              {code128Bars(label.code) ? null : <p className="text-muted-foreground">{t('labels.noBarcode')}</p>}
            </div>
            {children}
            <div className="grid gap-2">
              <Label htmlFor="label-copies" className={REQUIRED_LABEL_CLASS}>
                {t('labels.count')}
              </Label>
              <Input
                id="label-copies"
                value={copiesText}
                onChange={(event) => setCopiesText(event.target.value)}
                inputMode="numeric"
                className="max-sm:min-h-11"
                aria-required
                aria-invalid={copies === null}
              />
            </div>
          </div>
          <DialogFooter>
            <div className="flex flex-col gap-1 sm:items-end">
              <Button
                type="submit"
                className="max-sm:min-h-11"
                disabled={copies === null}
                aria-describedby={disabledReasonDescribedBy('label-print-reason', reason)}
              >
                {t('labels.submit')}
              </Button>
              <DisabledReason id="label-print-reason" reason={reason} />
            </div>
          </DialogFooter>
        </form>
      </DialogContent>
      <StockLabelSheet label={label} copies={copies ?? 0} />
    </Dialog>
  )
}
