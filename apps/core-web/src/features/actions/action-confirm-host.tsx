import { useEffect, useState, type ReactElement } from 'react'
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
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/lib/utils'

export type EntityActionConfirmRequest = {
  title: string
  description: string
  confirmLabel?: string
  cancelLabel?: string
  destructive?: boolean
  /** Free-text field shown in the dialog (optional); its trimmed, non-empty value is passed to `onConfirm`. */
  reason?: { label: string; placeholder?: string; maxLength: number }
  onConfirm: (reason?: string) => void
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
          {pending.reason ? (
            <div className="space-y-2">
              <Label htmlFor="entity-action-confirm-reason">{pending.reason.label}</Label>
              <Textarea
                id="entity-action-confirm-reason"
                value={reason}
                maxLength={pending.reason.maxLength}
                placeholder={pending.reason.placeholder}
                rows={2}
                onChange={(event) => setReason(event.target.value)}
              />
            </div>
          ) : null}
          <AlertDialogFooter>
            <AlertDialogCancel
              className="max-sm:min-h-11"
              onClick={() => setActiveConfirmRequest(null)}
            >
              {pending.cancelLabel ?? t('actions.cancel')}
            </AlertDialogCancel>
            <AlertDialogAction
              className={cn(
                'max-sm:min-h-11',
                pending.destructive && buttonVariants({ variant: 'destructive' }),
              )}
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
