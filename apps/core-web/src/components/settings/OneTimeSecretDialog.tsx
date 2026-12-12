import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { Copy } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

const OneTimeSecretContext = createContext<{ markCopied: (id: string) => void }>({ markCopied: () => undefined })

/** Copy buttons of secret values call `markCopied(id)` after a successful copy. */
export function useOneTimeSecret() {
  return useContext(OneTimeSecretContext)
}

type OneTimeSecretFieldProps = {
  id: string
  label: string
  copyLabel: string
  value: string
  /** Resolves true when the value reached the clipboard. */
  onCopy: (value: string) => Promise<boolean>
}

/** Read-only secret with a copy button; a successful copy lifts the close confirmation. */
export function OneTimeSecretField({ id, label, copyLabel, value, onCopy }: OneTimeSecretFieldProps) {
  const { markCopied } = useOneTimeSecret()
  return (
    <div className='space-y-2'>
      <Label htmlFor={id}>{label}</Label>
      <div className='flex flex-wrap gap-2 sm:flex-nowrap'>
        <Input id={id} readOnly value={value} className='font-mono text-xs' onFocus={(event) => event.currentTarget.select()} />
        <Button
          type='button'
          variant='outline'
          className='max-sm:min-h-11'
          onClick={() => {
            void onCopy(value).then((ok) => { if (ok) markCopied(id) })
          }}
        >
          <Copy className='mr-2 h-4 w-4' aria-hidden='true' />
          {copyLabel}
        </Button>
      </div>
    </div>
  )
}

type OneTimeSecretDialogProps = {
  open: boolean
  title: string
  /** How many different secret values must be copied before Escape closes without asking. */
  secretCount?: number
  onClose: () => void
  children: ReactNode
}

/**
 * Shared dialog for credentials that are shown only once. Escape or a click outside asks before closing until a
 * value was copied; "I have saved it" closes directly.
 */
export function OneTimeSecretDialog({ open, title, secretCount = 1, onClose, children }: OneTimeSecretDialogProps) {
  const { t } = useTranslation('settings')
  const [copiedIds, setCopiedIds] = useState<ReadonlySet<string>>(new Set())
  const copied = copiedIds.size >= secretCount
  const [confirmOpen, setConfirmOpen] = useState(false)

  useEffect(() => {
    if (!open) {
      setCopiedIds(new Set())
      setConfirmOpen(false)
    }
  }, [open])

  const context = useMemo(() => ({ markCopied: (id: string) => setCopiedIds((prev) => new Set(prev).add(id)) }), [])

  const requestClose = () => {
    if (copied) onClose()
    else setConfirmOpen(true)
  }

  return (
    <>
      <Dialog open={open} onOpenChange={(next) => { if (!next) requestClose() }}>
        <DialogContent aria-describedby={undefined}>
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
          </DialogHeader>
          <p className='text-sm font-medium'>{t('oneTimeSecret.onlyOnce')}</p>
          <OneTimeSecretContext.Provider value={context}>
            <div className='space-y-4'>{children}</div>
          </OneTimeSecretContext.Provider>
          <DialogFooter>
            <Button className='max-sm:min-h-11' onClick={onClose}>{t('oneTimeSecret.done')}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <AlertDialog open={open && confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent aria-describedby={undefined}>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('oneTimeSecret.confirm.title')}</AlertDialogTitle>
          </AlertDialogHeader>
          <p className='text-sm text-muted-foreground'>{t('oneTimeSecret.confirm.body')}</p>
          <AlertDialogFooter>
            <AlertDialogCancel className='max-sm:min-h-11'>{t('oneTimeSecret.confirm.back')}</AlertDialogCancel>
            <AlertDialogAction className='max-sm:min-h-11' onClick={onClose}>{t('oneTimeSecret.confirm.discard')}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
