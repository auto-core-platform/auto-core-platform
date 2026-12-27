import { useTranslation } from 'react-i18next'
import { Loader2 } from 'lucide-react'
import { useOnlineStatus } from '@/hooks/useOnlineStatus'
import type { SaveState } from '../types'

export function SaveStateIndicator({ state }: { state: SaveState }) {
  const { t } = useTranslation('workshop')
  const online = useOnlineStatus()
  if (state === 'idle') return null
  // AUT-3198: without network the text stays on the device and is sent later, so no endless "saving".
  if (!online && state !== 'saved') {
    return (
      <span className="text-xs font-medium text-warning" role="status">
        {t('mechanic.taskDetail.saveState.waiting')}
      </span>
    )
  }
  return (
    <span
      className={`text-xs font-medium ${
        state === 'saving'
          ? 'text-muted-foreground'
          : state === 'saved'
            ? 'text-success'
            : 'text-destructive'
      }`}
    >
      {state === 'saving' && (
        <span className="inline-flex items-center gap-1">
          <Loader2 className="h-3 w-3 animate-spin" />
          {t('mechanic.taskDetail.saveState.saving')}
        </span>
      )}
      {state === 'saved' && t('mechanic.taskDetail.saveState.saved')}
      {state === 'error' && t('mechanic.taskDetail.saveState.error')}
    </span>
  )
}
