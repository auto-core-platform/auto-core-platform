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
import { internalLinkTarget, registerNavigationInterceptor } from '@/lib/navigation-guard'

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

  useEffect(() => {
    if (!active) return
    return registerNavigationInterceptor((proceed) => setPending(() => proceed))
  }, [active])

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
  namespace = 'vehicleStock',
}: {
  open: boolean
  onCancel: () => void
  onDiscard: () => void
  /** Namespace holding the leave texts: `purchase.leave.*` in vehicleStock, `leaveGuard.*` in settings. */
  namespace?: 'vehicleStock' | 'settings'
}) {
  const { t: translate } = useTranslation(namespace)
  const t = (key: 'title' | 'body' | 'stay' | 'discard') =>
    namespace === 'settings' ? translate(`leaveGuard.${key}`) : translate(`purchase.leave.${key}`)
  return (
    <AlertDialog open={open} onOpenChange={(next) => !next && onCancel()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('title')}</AlertDialogTitle>
          <AlertDialogDescription>{t('body')}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel className="max-sm:min-h-11">{t('stay')}</AlertDialogCancel>
          <AlertDialogAction className="max-sm:min-h-11" onClick={onDiscard}>
            {t('discard')}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
