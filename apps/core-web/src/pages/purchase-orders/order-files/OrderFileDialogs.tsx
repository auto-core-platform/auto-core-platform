import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import type { OrderFileGroup } from '@/api/order-files'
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
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import type { useOrderFileRow } from './use-order-file-row'

const questionKeys = {
  FILE: 'orderFiles.question.FILE',
  PORTAL: 'orderFiles.question.PORTAL',
  EMAIL: 'orderFiles.question.EMAIL',
} as const

/** The repeat-download warning and the question whose "yes" alone marks the file as uploaded. */
export function OrderFileDialogs({
  file,
  name,
  row,
}: {
  file: OrderFileGroup
  name: string
  row: ReturnType<typeof useOrderFileRow>
}) {
  const { t } = useTranslation(['finance', 'common'])
  const [portalNumber, setPortalNumber] = useState('')
  const inputId = `po-portal-number-${file.settingId}`
  const submit = (event: FormEvent) => {
    event.preventDefault()
    void row.confirm(portalNumber)
  }

  return (
    <>
      <AlertDialog open={row.isRepeatOpen} onOpenChange={row.setRepeatOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('orderFiles.repeatTitle')}</AlertDialogTitle>
            <AlertDialogDescription>{t('orderFiles.repeatWarning')}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="min-h-11">{t('actions.cancel', { ns: 'finance' })}</AlertDialogCancel>
            <AlertDialogAction className="min-h-11" onClick={row.downloadAgain}>
              {t('orderFiles.downloadAgain')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <Dialog open={row.isConfirmOpen} onOpenChange={row.setConfirmOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t(questionKeys[file.method])}</DialogTitle>
          </DialogHeader>
          <form onSubmit={submit} className="space-y-4">
            <p className="text-sm text-muted-foreground">{name}</p>
            <div className="space-y-1">
              <Label htmlFor={inputId}>{t('orderFiles.portalNumber')}</Label>
              <Input
                id={inputId}
                className="min-h-11"
                maxLength={60}
                value={portalNumber}
                onChange={(event) => setPortalNumber(event.target.value)}
              />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" className="min-h-11" data-action-exempt="ui-state" onClick={() => row.setConfirmOpen(false)}>
                {t('orderFiles.notYet')}
              </Button>
              <Button type="submit" className="min-h-11" disabled={row.isConfirming}>
                {t('orderFiles.yes')}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  )
}
