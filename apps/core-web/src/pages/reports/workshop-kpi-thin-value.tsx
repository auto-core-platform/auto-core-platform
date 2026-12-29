import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'

/** Leistungsgrad / Erlös je gestempelter Std.: "—" with a hint (tap, hover, focus) when the value is null (under 1 h clocked). Figures hidden for too few people (`hidden`) stay a plain "—"; the page notice says why. */
export function ClockedRatioValue({ value, formatted, missing, hidden }: { value: string | null | undefined; formatted: string; missing: string; hidden?: boolean }): ReactNode {
  const { t } = useTranslation('reports')
  const [popoverOpen, setPopoverOpen] = useState(false)
  const [tooltipOpen, setTooltipOpen] = useState(false)
  if (value !== null || hidden) return formatted
  const hint = t('workshopKpi.thinClocked')
  return (
    <Popover open={popoverOpen} onOpenChange={setPopoverOpen}>
      <Tooltip open={tooltipOpen && !popoverOpen} onOpenChange={setTooltipOpen}>
        <TooltipTrigger asChild>
          <PopoverTrigger asChild>
            <button
              type="button"
              aria-label={`${missing} – ${hint}`}
              className="-m-3.5 inline-flex min-h-11 min-w-11 cursor-help items-center justify-center rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:m-0 sm:min-h-0 sm:min-w-0 sm:pointer-coarse:-m-3.5 sm:pointer-coarse:min-h-11 sm:pointer-coarse:min-w-11"
            >
              {missing}
            </button>
          </PopoverTrigger>
        </TooltipTrigger>
        <TooltipContent className="hidden sm:block">{hint}</TooltipContent>
      </Tooltip>
      <PopoverContent aria-label={hint} className="w-72 text-xs">{hint}</PopoverContent>
    </Popover>
  )
}
