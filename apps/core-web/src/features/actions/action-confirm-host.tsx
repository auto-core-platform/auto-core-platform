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
import { cn } from '@/lib/utils'

export type EntityActionConfirmRequest = {
  title: string
  description: string
  confirmLabel?: string
  cancelLabel?: string
  destructive?: boolean
  onConfirm: () => void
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

  const handleConfirm = () => {
    const callback = pending?.onConfirm
    setActiveConfirmRequest(null)
    callback?.()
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
