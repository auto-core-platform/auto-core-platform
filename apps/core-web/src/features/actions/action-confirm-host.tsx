import { lazy, Suspense, useEffect, useState, type ReactElement, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { buttonVariants } from '@/components/ui/button'
import { cn } from '@/lib/utils'

/** This host is part of the startup bundle; the few confirmations with a required reason load the line on demand. */
const DisabledReason = lazy(() => import('@/components/ui/disabled-reason').then((module) => ({ default: module.DisabledReason })))

const MISSING_REASON_ID = 'entity-action-confirm-missing'

function MissingReasonLine({ reason }: { reason: string | undefined }) {
  if (!reason) return null
  return (
    <Suspense fallback={null}>
      <DisabledReason id={MISSING_REASON_ID} reason={reason} className="pt-1 max-sm:text-center sm:order-last sm:basis-full sm:text-right" />
    </Suspense>
  )
}

/** What the disabled confirm button waits for, when the action names it. */
function missingReasonOf(pending: EntityActionConfirmRequest | null, reason: string): string | undefined {
  return pending?.reason?.required && !reason.trim() ? pending.reason.missing : undefined
}

export type EntityActionConfirmRequest = {
  title: string
  description: string
  confirmLabel?: string
  cancelLabel?: string
  destructive?: boolean
  /** Shown under the description; following a link in it closes the dialog. */
  details?: ReactNode
  /** Free-text field shown in the dialog (optional); `missing` says below the button that it has to be filled. Its trimmed, non-empty value is passed to `onConfirm`. */
  reason?: { label: string; placeholder?: string; maxLength: number; required?: boolean; missing?: string }
  onConfirm: (reason?: string) => void
  /** Runs when the dialog is closed; also after a confirm, so a caller that already settled ignores it. */
  onCancel?: () => void
  /** A ready-made element (the estimate question of AUT-2023) shown as it is, in place of the confirm dialog. */
  element?: ReactElement
}

type ConfirmListener = (request: EntityActionConfirmRequest | null) => void

let activeRequest: EntityActionConfirmRequest | null = null
const listeners = new Set<ConfirmListener>()

function setActiveConfirmRequest(next: EntityActionConfirmRequest | null): void {
  activeRequest = next
  for (const listener of listeners) {
    listener(activeRequest)
  }
}

export function requestEntityActionConfirm(request: EntityActionConfirmRequest): void {
  setActiveConfirmRequest(request)
}

export function EntityActionConfirmHost() {
  const { t } = useTranslation('common')
  const [pending, setPending] = useState<EntityActionConfirmRequest | null>(activeRequest)

  useEffect(() => {
    listeners.add(setPending)
    setPending(activeRequest)
    return () => {
      listeners.delete(setPending)
    }
  }, [])

  const [reason, setReason] = useState('')
  useEffect(() => {
    setReason('')
  }, [pending])

  const missingReason = missingReasonOf(pending, reason)

  const handleConfirm = () => {
    const callback = pending?.onConfirm
    const trimmed = reason.trim()
    setActiveConfirmRequest(null)
    callback?.(trimmed || undefined)
  }

  return (
    pending?.element ?? (
    <AlertDialog
      open={Boolean(pending)}
      onOpenChange={(open) => {
        if (!open) {
          pending?.onCancel?.()
          setActiveConfirmRequest(null)
        }
      }}
    >
      {pending ? (
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{pending.title}</AlertDialogTitle>
            <AlertDialogDescription className="whitespace-pre-line">{pending.description}</AlertDialogDescription>
          </AlertDialogHeader>
          {pending.details ? (
            <div
              onClickCapture={(event) => {
                if ((event.target as Element).closest('a')) setActiveConfirmRequest(null)
              }}
            >
              {pending.details}
            </div>
          ) : null}
          {pending.reason ? (
            <div className="space-y-2">
              <label htmlFor="entity-action-confirm-reason" className="text-sm font-medium leading-none">
                {pending.reason.label}
              </label>
              <input
                id="entity-action-confirm-reason"
                type="text"
                aria-required={pending.reason.required || undefined}
                className="flex h-9 max-sm:min-h-11 pointer-coarse:min-h-11 w-full rounded-md border border-input bg-transparent px-3 py-1 text-base shadow-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring md:text-sm"
                value={reason}
                maxLength={pending.reason.maxLength}
                placeholder={pending.reason.placeholder}
                onChange={(event) => setReason(event.target.value)}
              />
            </div>
          ) : null}
          <AlertDialogFooter className="sm:flex-wrap">
            <AlertDialogCancel
              className="max-sm:min-h-11"
              onClick={() => {
                pending.onCancel?.()
                setActiveConfirmRequest(null)
              }}
            >
              {pending.cancelLabel ?? t('actions.cancel')}
            </AlertDialogCancel>
            {/* Stacked on a phone it stands between both buttons, else in a row of its own below them. */}
            <MissingReasonLine reason={missingReason} />
            <AlertDialogAction
              className={cn(
                'max-sm:min-h-11',
                pending.destructive && buttonVariants({ variant: 'destructive' }),
              )}
              disabled={Boolean(pending.reason?.required) && !reason.trim()}
              aria-describedby={missingReason && MISSING_REASON_ID}
              onClick={handleConfirm}
            >
              {pending.confirmLabel ?? t('actions.confirm')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      ) : null}
    </AlertDialog>
    )
  )
}
