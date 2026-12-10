import * as React from "react"
import { Info } from "lucide-react"

import { cn } from "@/lib/utils"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"

type InfoHintProps = {
    /** Hint text (already translated) or a node. */
    children: React.ReactNode
    /** Translated accessible name of the trigger. */
    label: string
    className?: string
    contentClassName?: string
    align?: React.ComponentProps<typeof PopoverContent>["align"]
    side?: React.ComponentProps<typeof PopoverContent>["side"]
    "data-testid"?: string
}

/**
 * The one info hint of the app: a small icon whose button is 44x44px below the `sm` breakpoint (negative margin keeps
 * the layout unchanged). Tooltip on hover/keyboard focus, popover on tap/Enter/Space; Escape and outside click close it.
 * Place it next to a heading, never inside one.
 */
function InfoHint({
    children,
    label,
    className,
    contentClassName,
    align,
    side,
    "data-testid": testId,
}: InfoHintProps) {
    const [popoverOpen, setPopoverOpen] = React.useState(false)
    const [tooltipOpen, setTooltipOpen] = React.useState(false)

    return (
        <Popover open={popoverOpen} onOpenChange={setPopoverOpen}>
            <Tooltip open={tooltipOpen && !popoverOpen} onOpenChange={setTooltipOpen}>
                <TooltipTrigger asChild>
                    <PopoverTrigger asChild>
                        <button
                            type="button"
                            aria-label={label}
                            data-testid={testId}
                            className={cn(
                                "-m-3.5 inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:m-0 sm:min-h-5 sm:min-w-5 sm:pointer-coarse:-m-3.5 sm:pointer-coarse:min-h-11 sm:pointer-coarse:min-w-11",
                                className
                            )}
                        >
                            <Info className="h-4 w-4" aria-hidden="true" />
                        </button>
                    </PopoverTrigger>
                </TooltipTrigger>
                <TooltipContent side={side} align={align} className={cn("hidden sm:block", contentClassName)}>
                    {children}
                </TooltipContent>
            </Tooltip>
            <PopoverContent
                side={side}
                align={align}
                aria-label={label}
                className={cn("w-72 text-xs", contentClassName)}
            >
                {children}
            </PopoverContent>
        </Popover>
    )
}

export { InfoHint }
export type { InfoHintProps }
