import { useTranslation } from 'react-i18next'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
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
  return { onHand, counted, difference: Math.round((counted - onHand) * 1000) / 1000 }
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
