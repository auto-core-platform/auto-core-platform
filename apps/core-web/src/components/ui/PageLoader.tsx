import { useTranslation } from 'react-i18next'

/** Part of the startup bundle: animated with CSS, so no page has to load framer-motion first (AUT-4927). */
export function PageLoader() {
  const { t } = useTranslation('common')
  return (
    <div className="flex min-h-[50vh] w-full flex-col items-center justify-center space-y-4">
      <div className="flex h-16 w-16 animate-page-loader-mark items-center justify-center rounded-2xl bg-foreground text-xl font-bold tracking-tighter text-background shadow-xl motion-reduce:animate-none">
        ACP
      </div>
      <div className="flex flex-col items-center space-y-1">
        <p className="text-sm font-medium text-muted-foreground">{t('pageLoader.loading')}</p>
        <div className="h-1 w-24 overflow-hidden rounded-full bg-border">
          <div className="h-full w-1/2 animate-page-loader-bar bg-foreground motion-reduce:animate-none" />
        </div>
      </div>
    </div>
  )
}
