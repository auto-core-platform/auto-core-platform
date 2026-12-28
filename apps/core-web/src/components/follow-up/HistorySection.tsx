import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

/** "Verlauf" block with its loading, error and empty states; the entries are the list items passed in. */
export function HistorySection({
  isLoading,
  isError,
  count,
  children,
}: {
  isLoading: boolean
  isError: boolean
  count: number
  children: ReactNode
}) {
  const { t } = useTranslation('vehicles')
  return (
    <section aria-label={t('followUp.history.title')} className="space-y-2">
      <h3 className="text-sm font-medium">{t('followUp.history.title')}</h3>
      {isLoading ? <p className="text-sm text-muted-foreground">{t('followUp.history.loading')}</p> : null}
      {isError ? (
        <p role="alert" className="text-sm text-destructive">
          {t('followUp.history.error')}
        </p>
      ) : null}
      {!isLoading && !isError && count === 0 ? (
        <p className="text-sm text-muted-foreground">{t('followUp.history.empty')}</p>
      ) : null}
      {count > 0 ? <ul className="space-y-2">{children}</ul> : null}
    </section>
  )
}
