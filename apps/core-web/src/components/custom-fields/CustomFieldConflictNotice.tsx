import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { getErrorMessage } from '@/lib/error-utils'

type Props = {
  /** What the user had entered. */
  input: string
  /** The stored value, shown once it was read again; null until then. */
  stored: string | null
  onReload: () => Promise<unknown>
}

/** A refused save over a value someone else changed: the input stays, reloading shows what is stored. */
export function CustomFieldConflictNotice({ input, stored, onReload }: Props) {
  const { t } = useTranslation('common')
  const [loading, setLoading] = useState(false)
  const reload = async () => {
    setLoading(true)
    try {
      await onReload()
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('customFields.conflict.reloadFailed')))
    } finally {
      setLoading(false)
    }
  }
  return (
    <div role="alert" className="mt-1 space-y-1 rounded-md border border-warning/40 bg-muted/50 p-2 text-xs">
      <p>{t('customFields.conflict.changed')}</p>
      <p className="wrap-anywhere">{t('customFields.conflict.yourInput', { value: input })}</p>
      {stored === null ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="min-h-11"
          data-action-exempt="ui-state"
          disabled={loading}
          onClick={() => void reload()}
        >
          {t('customFields.conflict.reload')}
        </Button>
      ) : (
        <p className="wrap-anywhere">{t('customFields.conflict.stored', { value: stored })}</p>
      )}
    </div>
  )
}
