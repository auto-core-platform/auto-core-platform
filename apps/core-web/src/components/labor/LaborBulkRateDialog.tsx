import { useTranslation } from 'react-i18next'

import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { DateField } from '@/components/ui/date-field'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { InfoHint } from '@/components/ui/info-hint'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { parseBulkValue, type BulkRateMode } from './bulk-rate-form'
import { LaborBulkRatePreview } from './LaborBulkRatePreview'
import { useBulkRateDialog } from './use-bulk-rate-dialog'

const MODES = [
  { mode: 'SET', label: 'labor.workValues.bulk.modeSet', field: 'labor.workValues.bulk.rate', invalid: 'labor.workValues.errors.rate' },
  { mode: 'PERCENT', label: 'labor.workValues.bulk.modePercent', field: 'labor.workValues.bulk.percent', invalid: 'labor.workValues.bulk.invalidPercent' },
  { mode: 'AMOUNT', label: 'labor.workValues.bulk.modeAmount', field: 'labor.workValues.bulk.amount', invalid: 'labor.workValues.bulk.invalidAmount' },
] as const

type Props = { open: boolean; search: string; categoryId: string; categoryName?: string; onClose: () => void }

/** Changes the hourly rate of the current filter today or from a later day, with old and new rates first. */
export function LaborBulkRateDialog({ open, search, categoryId, categoryName, onClose }: Props) {
  const { t } = useTranslation('settings')
  const mayChangeCategories = can(useAccess(), 'labor.category.manage')
  const { form, today, setDateInvalid, update, preview, previewError, reason, canApply, apply } = useBulkRateDialog({
    open,
    search,
    categoryId,
    mayChangeCategories,
    onClose,
  })
  const current = MODES.find((entry) => entry.mode === form.mode) ?? MODES[0]
  const invalidValue = form.value !== '' && parseBulkValue(form.mode, form.value) === null

  return (
    <Dialog open={open} onOpenChange={(next) => (next ? undefined : onClose())}>
      <DialogContent fullScreenOnPhone className="sm:max-h-[90dvh] sm:max-w-[420px] sm:overflow-y-auto">
        <DialogHeader>
          <div className="flex items-center gap-2">
            <DialogTitle>{t('labor.workValues.bulk.title')}</DialogTitle>
            <InfoHint label={t('labor.workValues.bulk.noteAria')}>{t('labor.workValues.bulk.note')}</InfoHint>
          </div>
        </DialogHeader>
        {categoryName ? <p className="text-sm font-medium">{t('labor.workValues.bulk.onlyCategory', { name: categoryName })}</p> : null}
        {search ? <p className="text-sm font-medium">{t('labor.workValues.bulk.onlySearch', { search })}</p> : null}
        <div className="space-y-1">
          <Label htmlFor="labor-bulk-mode">{t('labor.workValues.bulk.mode')}</Label>
          <select
            id="labor-bulk-mode"
            value={form.mode}
            onChange={(event) => update({ mode: event.target.value as BulkRateMode, value: '' })}
            className="min-h-11 w-full rounded-md border bg-background px-3 text-base md:text-sm"
          >
            {MODES.map((entry) => (
              <option key={entry.mode} value={entry.mode}>
                {t(entry.label)}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1">
          <Label htmlFor="labor-bulk-rate">{t(current.field)}</Label>
          <Input
            id="labor-bulk-rate"
            className="min-h-11"
            // Percent and amount may be negative; the decimal keypad has no minus sign.
            inputMode={form.mode === 'SET' ? 'decimal' : 'text'}
            value={form.value}
            onChange={(event) => update({ value: event.target.value })}
          />
          {invalidValue ? (
            <p role="alert" className="text-sm text-destructive">
              {t(current.invalid)}
            </p>
          ) : null}
        </div>
        <div className="space-y-1">
          <Label htmlFor="labor-bulk-valid-from">{t('labor.workValues.bulk.validFrom')}</Label>
          <DateField id="labor-bulk-valid-from" className="min-h-11" minDate={today} value={form.validFrom} onChange={(validFrom) => update({ validFrom })} onInvalidChange={setDateInvalid} />
        </div>
        {mayChangeCategories ? (
          <div className="flex min-h-11 items-center gap-3">
            <Checkbox
              id="labor-bulk-categories"
              checked={form.includeCategories}
              onCheckedChange={(checked) => update({ includeCategories: checked === true })}
            />
            <Label htmlFor="labor-bulk-categories" className="flex min-h-11 flex-1 items-center">
              {t('labor.workValues.bulk.withCategories')}
            </Label>
          </div>
        ) : null}
        <p className="text-sm text-muted-foreground">{t('labor.workValues.bulk.priceGroups')}</p>
        {preview ? <LaborBulkRatePreview preview={preview} onSelect={(includeRates) => update({ includeRates })} /> : null}
        {previewError ? (
          <p role="alert" className="text-sm text-destructive">
            {previewError}
          </p>
        ) : null}
        <DialogFooter className="max-sm:gap-2">
          <Button type="button" variant="outline" className="min-h-11" onClick={onClose}>
            {t('labor.workValues.cancel')}
          </Button>
          <div className="flex flex-col gap-1">
            <Button
              type="button"
              className="min-h-11"
              onClick={() => void apply()}
              disabled={!canApply}
              aria-describedby={disabledReasonDescribedBy('labor-bulk-apply-reason', reason)}
            >
              {t('labor.workValues.bulk.apply')}
            </Button>
            <DisabledReason id="labor-bulk-apply-reason" reason={reason} />
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
