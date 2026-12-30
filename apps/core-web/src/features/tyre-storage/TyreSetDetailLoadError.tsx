import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'

export function TyreSetDetailLoadError({ onRetry }: { onRetry: () => void }) {
  const { t } = useTranslation(['errors', 'common'])
  return (
    <form
      className="space-y-3"
      onSubmit={(event) => {
        event.preventDefault()
        onRetry()
      }}
    >
      <p role="alert" className="text-sm text-destructive">
        {t('errors:generic.unexpected')}
      </p>
      <Button type="submit" variant="outline">
        {t('common:actions.retry')}
      </Button>
    </form>
  )
}
