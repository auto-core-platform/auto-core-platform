import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { billChangeText, type BillConflict } from '../bill-conflict'

/** Someone else saved the draft first (AUT-3259): "Reload" mounts the form again with the stored bill. */
export function PurchaseBillConflictNotice({ conflict, onReload }: { conflict: BillConflict; onReload?: () => void }) {
  const { t } = useTranslation('finance')
  const noticeRef = useRef<HTMLDivElement>(null)
  // It appears above a form that is often scrolled further down and is locked from now on: bring it into view.
  useEffect(() => {
    noticeRef.current?.focus({ preventScroll: true })
    noticeRef.current?.scrollIntoView({ block: 'center' })
  }, [])
  return (
    <Alert ref={noticeRef} tabIndex={-1} data-testid="purchase-bill-conflict">
      <AlertTitle as="h2">{billChangeText(conflict)}</AlertTitle>
      <AlertDescription className="space-y-2">
        <p>{t('purchaseBills.conflict.unsaved')}</p>
        <Button type="button" className="min-h-11" data-action-exempt="ui-state" onClick={onReload}>
          {t('purchaseBills.conflict.reload')}
        </Button>
      </AlertDescription>
    </Alert>
  )
}
