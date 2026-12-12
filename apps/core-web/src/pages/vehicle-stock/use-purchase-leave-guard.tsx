import { useCallback, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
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
import { useBeforeUnloadGuard } from '@/hooks/useBeforeUnloadGuard'

function internalLinkTarget(event: MouseEvent): string | null {
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey) return null
  const anchor = (event.target as Element | null)?.closest?.('a[href]')
  if (!(anchor instanceof HTMLAnchorElement) || (anchor.target && anchor.target !== '_self')) return null
  const url = new URL(anchor.href, window.location.href)
  if (url.origin !== window.location.origin) return null
  const target = url.pathname + url.search + url.hash
  return target === window.location.pathname + window.location.search + window.location.hash ? null : target
}

/**
 * Asks before leaving the page while `active` (input that is not saved): reload and tab close via the browser prompt,
 * in-app links and `leave(action)` via a dialog. The app uses a non-data router, so `useBlocker` is not available.
 */
export function usePurchaseLeaveGuard(active: boolean) {
  const navigate = useNavigate()
  const [pending, setPending] = useState<(() => void) | null>(null)
  useBeforeUnloadGuard(active)

  useEffect(() => {
    if (!active) return
    const onClick = (event: MouseEvent) => {
      const target = internalLinkTarget(event)
      if (!target) return
      event.preventDefault()
      event.stopPropagation()
      setPending(() => () => navigate(target))
    }
    document.addEventListener('click', onClick, true)
    return () => document.removeEventListener('click', onClick, true)
  }, [active, navigate])

  const leave = useCallback(
    (action: () => void) => {
      if (active) setPending(() => action)
      else action()
    },
    [active],
  )
  const cancel = useCallback(() => setPending(null), [])
  const discard = useCallback(() => {
    const action = pending
    setPending(null)
    action?.()
  }, [pending])
  return { leave, dialogOpen: pending !== null, cancel, discard }
}

export function PurchaseLeaveDialog({
  open,
  onCancel,
  onDiscard,
}: {
  open: boolean
  onCancel: () => void
  onDiscard: () => void
}) {
  const { t } = useTranslation('vehicleStock')
  return (
    <AlertDialog open={open} onOpenChange={(next) => !next && onCancel()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('purchase.leave.title')}</AlertDialogTitle>
          <AlertDialogDescription>{t('purchase.leave.body')}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel className="max-sm:min-h-11">{t('purchase.leave.stay')}</AlertDialogCancel>
          <AlertDialogAction className="max-sm:min-h-11" onClick={onDiscard}>
            {t('purchase.leave.discard')}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
