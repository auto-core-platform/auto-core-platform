import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { TooltipHint } from '@/components/ui/tooltip'

/** Leistungsgrad / Erlös je gestempelter Std.: "—" with a hint when the API sends null (under 1 h clocked). */
export function ClockedRatioValue({ value, formatted, missing }: { value: string | null | undefined; formatted: string; missing: string }): ReactNode {
  const { t } = useTranslation('reports')
  if (value !== null) return formatted
  const hint = t('workshopKpi.thinClocked')
  return (
    <TooltipHint hint={hint}>
      <button type="button" aria-label={`${missing} – ${hint}`} className="cursor-help rounded-sm focus-visible:outline focus-visible:outline-2">{missing}</button>
    </TooltipHint>
  )
}
