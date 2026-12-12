import type { ComponentProps } from 'react'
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

/** The "Einbuchen" button; while required fields are missing its tooltip and description name them. */
export function PurchaseReceiveAction<TRecord, TRunContext>({
  missingHint,
  ...button
}: ReceiveButtonProps<TRecord, TRunContext> & { missingHint: string }) {
  return (
    <Tooltip delayDuration={0}>
      <TooltipTrigger asChild>
        <span className="inline-flex">
          <RegistryActionButton
            {...button}
            variant="default"
            showIcon={false}
            whenUnavailable="disable"
            className="max-sm:min-h-11"
            aria-describedby={missingHint ? MISSING_HINT_ID : undefined}
          />
        </span>
      </TooltipTrigger>
      {missingHint ? <TooltipContent>{missingHint}</TooltipContent> : null}
    </Tooltip>
  )
}
