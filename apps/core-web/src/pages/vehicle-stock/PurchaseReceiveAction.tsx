import { useId, type ComponentProps } from 'react'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'

const MISSING_HINT_ID = 'purchase-missing-hint'

/** Visible "what is missing" line at the head of the purchase form; nothing while the hint is empty. */
export function PurchaseMissingHint({ hint }: { hint: string }) {
  if (!hint) return null
  return (
    <p id={MISSING_HINT_ID} role="status" className="text-sm text-muted-foreground">
      {hint}
    </p>
  )
}

type ReceiveButtonProps<TRecord, TRunContext> = Pick<
  ComponentProps<typeof RegistryActionButton<TRecord, TRunContext>>,
  'action' | 'record' | 'runContext' | 'access'
>

/**
 * The "Einbuchen" button; while required fields are missing its tooltip and description name them. A missing tax
 * answer disables it, with the reason on a line below (AUT-3579).
 */
export function PurchaseReceiveAction<TRecord, TRunContext>({
  missingHint,
  blockedReason,
  ...button
}: ReceiveButtonProps<TRecord, TRunContext> & { missingHint: string; blockedReason?: string | null }) {
  const reasonId = useId()
  const describedBy = [missingHint ? MISSING_HINT_ID : null, disabledReasonDescribedBy(reasonId, blockedReason)]
    .filter(Boolean)
    .join(' ')
  return (
    <div className="flex flex-col items-start gap-1 sm:items-end">
      <Tooltip delayDuration={0}>
        <TooltipTrigger asChild>
          <span className="inline-flex">
            <RegistryActionButton
              {...button}
              variant="default"
              showIcon={false}
              whenUnavailable="disable"
              className="max-sm:min-h-11"
              aria-describedby={describedBy || undefined}
            />
          </span>
        </TooltipTrigger>
        {missingHint ? <TooltipContent>{missingHint}</TooltipContent> : null}
      </Tooltip>
      <DisabledReason id={reasonId} reason={blockedReason} />
    </div>
  )
}
