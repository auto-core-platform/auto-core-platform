import { cn } from "@/lib/utils"

/** Longest reason line: one short line (Kompakte Texte). */
export const DISABLED_REASON_MAX_LENGTH = 60

type DisabledReasonProps = {
    /** Id the disabled button points to with `aria-describedby` (see `disabledReasonDescribedBy`). */
    id: string
    /** Translated, user-fixable reason. Empty or missing: the action is enabled and nothing renders. */
    reason: string | null | undefined
    className?: string
}

/**
 * The visible line directly under a disabled primary button: why it is disabled and what to fix. Never a tooltip or
 * `title` (no hover on touch). Renders only while a reason exists, once per button (never per list row).
 */
function DisabledReason({ id, reason, className }: DisabledReasonProps) {
    if (!reason) return null
    return (
        <p id={id} data-testid="disabled-reason" className={cn("text-xs text-muted-foreground", className)}>
            {reason}
        </p>
    )
}

/** `aria-describedby` for the button: set only while the reason line is rendered. */
function disabledReasonDescribedBy(id: string, reason: string | null | undefined): string | undefined {
    return reason ? id : undefined
}

export { DisabledReason, disabledReasonDescribedBy }
