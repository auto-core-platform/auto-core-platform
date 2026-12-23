import { useTranslation } from 'react-i18next'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'

type ScannerEntryActionsProps = {
  entry: { blocked: boolean; used: boolean }
  /** A revoked integration refuses every scan, so there is nothing to block. */
  revoked: boolean
  onRemove: () => void
  onSetBlocked: (blocked: boolean) => void
}

/** A never-used entry is removed; a used one is blocked and unblocked, so its log stays. */
export function ScannerEntryActions({ entry, revoked, onRemove, onSetBlocked }: ScannerEntryActionsProps) {
  const { t } = useTranslation('settings')
  return (
    <div className='flex flex-wrap items-center gap-2'>
      {entry.blocked ? <Badge variant='destructive'>{t('scanner.blocked')}</Badge> : null}
      {!revoked && (entry.used || entry.blocked) ? (
        <Button variant='outline' size='sm' className='min-h-11' onClick={() => onSetBlocked(!entry.blocked)}>
          {entry.blocked ? t('scanner.actions.unblock') : t('scanner.actions.block')}
        </Button>
      ) : null}
      {entry.used ? null : (
        <Button variant='outline' size='sm' className='min-h-11' onClick={onRemove}>
          {t('scanner.actions.remove')}
        </Button>
      )}
    </div>
  )
}
