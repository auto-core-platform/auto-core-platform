import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { formatNumber } from '@/lib/format'

export type AdjustMode = 'count' | 'delta'

export type CountPreview = {
  onHand: number
  counted: number
  difference: number
}

/** Counted minus current bin stock; null while either side is not a valid number yet. */
export function computeCountPreview(
  onHandText: string | undefined,
  countedText: string,
): CountPreview | null {
  if (onHandText === undefined || countedText.trim() === '') return null
  const onHand = Number(onHandText)
  const counted = Number(countedText)
  if (Number.isNaN(onHand) || Number.isNaN(counted) || counted < 0) return null
  return {
    onHand,
    counted,
    difference: Math.round((counted - onHand) * 1000) / 1000,
  }
}

export function AdjustModeToggle({
  mode,
  onChange,
}: {
  mode: AdjustMode
  onChange: (next: AdjustMode) => void
}) {
  const { t } = useTranslation('inventory')
  return (
    <ToggleGroup
      type="single"
      variant="outline"
      value={mode}
      onValueChange={(next) => {
        if (next === 'count' || next === 'delta') onChange(next)
      }}
      aria-label={t('dialogs.adjustStock.modeLabel')}
      className="grid grid-cols-2 gap-2"
    >
      <ToggleGroupItem value="count" className="min-h-11">
        {t('dialogs.adjustStock.modeCount')}
      </ToggleGroupItem>
      <ToggleGroupItem value="delta" className="min-h-11">
        {t('dialogs.adjustStock.modeDelta')}
      </ToggleGroupItem>
    </ToggleGroup>
  )
}

export function CountSummary({ preview }: { preview: CountPreview }) {
  const { t } = useTranslation('inventory')
  const sign = preview.difference > 0 ? '+' : ''
  return (
    <p
      data-testid="adjust-count-summary"
      className="rounded-md border border-border bg-muted/40 p-3 text-sm tabular-nums"
    >
      {t('dialogs.adjustStock.countSummary', {
        current: formatNumber(preview.onHand),
        counted: formatNumber(preview.counted),
        difference: `${sign}${formatNumber(preview.difference)}`,
      })}
    </p>
  )
}

/** Mode state of the correction dialog: counted quantity vs. signed delta, plus the derived count preview. */
export function useAdjustMode(params: {
  quantityText: string
  quantityOnHand: string | undefined
  onQuantityReset: () => void
}) {
  const { quantityText, quantityOnHand, onQuantityReset } = params
  const [modeChoice, setModeChoice] = React.useState<AdjustMode | null>(null)
  const resetMode = React.useCallback(() => setModeChoice(null), [])
  const mode: AdjustMode = modeChoice ?? 'delta'
  const countPreview = mode === 'count' ? computeCountPreview(quantityOnHand, quantityText) : null

  return {
    mode,
    countPreview,
    effectiveQuantityText: mode === 'count' ? String(countPreview?.difference ?? '') : quantityText,
    resetMode,
    changeMode: (next: AdjustMode) => {
      setModeChoice(next)
      onQuantityReset()
    },
    // "Inventurdifferenz" counts the bin: default to the counted quantity unless the user already chose or typed.
    defaultModeForReason: (reason: string) => {
      if (reason === 'INVENTORY_COUNT' && modeChoice === null && quantityText === '') setModeChoice('count')
    },
  }
}

export function AdjustQuantityField(props: {
  mode: AdjustMode
  quantityText: string
  onQuantityChange: (next: string) => void
  quantityError: string | null
  countPreview: CountPreview | null
  /** On-hand quantity of the chosen bin, null until a bin and its valuation are loaded. */
  currentStock: string | null
}) {
  const { mode, quantityText, onQuantityChange, quantityError, countPreview, currentStock } = props
  const { t } = useTranslation('inventory')
  const isCount = mode === 'count'
  const hintKey = isCount
    ? 'dialogs.adjustStock.countedQuantityHint'
    : 'dialogs.adjustStock.signedQuantityHint'
  return (
    <div className="grid gap-2">
      <Label htmlFor="adjust-quantity">
        {isCount ? t('dialogs.adjustStock.countedQuantity') : t('dialogs.adjustStock.signedQuantity')}
      </Label>
      <Input
        id="adjust-quantity"
        name="quantity"
        type="number"
        step="0.001"
        min={isCount ? 0 : undefined}
        value={quantityText}
        onChange={(e) => onQuantityChange(e.target.value)}
        className="max-sm:min-h-11"
        aria-invalid={quantityError ? true : undefined}
        aria-describedby={quantityError ? 'adjust-quantity-error' : undefined}
        required
      />
      {quantityError ? (
        <p id="adjust-quantity-error" role="alert" className="text-xs text-destructive">
          {quantityError}
        </p>
      ) : (
        <p className="text-xs text-muted-foreground">{t(hintKey)}</p>
      )}
      {isCount && currentStock !== null && !countPreview ? (
        <p data-testid="adjust-current-stock" className="text-xs text-muted-foreground tabular-nums">
          {t('dialogs.adjustStock.currentStock', {
            current: formatNumber(Number(currentStock)),
          })}
        </p>
      ) : null}
      {countPreview ? <CountSummary preview={countPreview} /> : null}
    </div>
  )
}
