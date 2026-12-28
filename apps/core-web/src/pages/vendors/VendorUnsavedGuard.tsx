import { useCallback, useRef, useState, type MouseEvent, type ReactNode } from 'react'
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
import { Badge } from '@/components/ui/badge'
import { buttonVariants } from '@/components/ui/button'
import { useUnsavedLeaveGuard } from '@/hooks/useUnsavedLeaveGuard'
import { cn } from '@/lib/utils'
import { VendorUnsavedContext, type RegisterUnsavedPart, type UnsavedPart } from './vendor-unsaved'

type Pending = { proceed: () => void; titles: string[] }

/** Mark on a card whose input is not saved yet. */
export function VendorUnsavedBadge({ dirty }: { dirty: boolean }) {
  const { t } = useTranslation('finance')
  return dirty ? <Badge variant='outline'>{t('vendors.detail.unsaved.badge')}</Badge> : null
}

/**
 * Asks "save, discard or back" before the sidebar, a link, Strg+K or browser back drops input of a registered part;
 * reload and tab close get the browser's own question.
 */
export function VendorUnsavedGuard({ children }: { children: ReactNode }) {
  const { t } = useTranslation('finance')
  const parts = useRef(new Set<() => UnsavedPart>())
  const [pending, setPending] = useState<Pending | null>(null)
  const [saving, setSaving] = useState(false)

  const register = useCallback<RegisterUnsavedPart>((read) => {
    parts.current.add(read)
    return () => {
      parts.current.delete(read)
    }
  }, [])

  const dirtyParts = () => [...parts.current].map((read) => read()).filter((part) => part.dirty)

  useUnsavedLeaveGuard(
    () => dirtyParts().length > 0,
    (proceed) => setPending({ proceed, titles: dirtyParts().map((part) => part.title) }),
  )

  const discard = () => {
    setPending(null)
    pending?.proceed()
  }

  const save = async (event: MouseEvent) => {
    // The dialog stays open until the answer is there.
    event.preventDefault()
    setSaving(true)
    const failed: UnsavedPart[] = []
    for (const part of dirtyParts()) {
      if (!(await part.save())) failed.push(part)
    }
    setSaving(false)
    setPending(null)
    if (failed.length === 0) pending?.proceed()
    else failed[0].form.current?.scrollIntoView?.({ block: 'center' })
  }

  return (
    <VendorUnsavedContext.Provider value={register}>
      {children}
      <AlertDialog open={pending !== null} onOpenChange={(open) => !open && !saving && setPending(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('vendors.detail.unsaved.title')}</AlertDialogTitle>
            <AlertDialogDescription>{pending?.titles.join(', ')}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className='gap-2 sm:gap-0'>
            <AlertDialogCancel className='mt-0 min-h-11' disabled={saving}>
              {t('vendors.detail.unsaved.back')}
            </AlertDialogCancel>
            <AlertDialogAction className={cn(buttonVariants({ variant: 'outline' }), 'min-h-11 text-foreground')} disabled={saving} onClick={discard}>
              {t('vendors.detail.unsaved.discard')}
            </AlertDialogAction>
            <AlertDialogAction className='min-h-11' disabled={saving} onClick={(event) => void save(event)}>
              {t('vendors.detail.unsaved.save')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </VendorUnsavedContext.Provider>
  )
}
