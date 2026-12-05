import { useTranslation } from 'react-i18next'

/** One short line: the member holds no permission here. No default shell, no actions. */
export function NoAccessState() {
  const { t } = useTranslation('common')
  return (
    <div role="status" className="flex min-h-[40vh] items-center justify-center px-4 text-center text-sm text-muted-foreground">
      {t('access.none')}
    </div>
  )
}
