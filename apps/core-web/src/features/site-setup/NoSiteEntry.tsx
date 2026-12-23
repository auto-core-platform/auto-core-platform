import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { Check } from 'lucide-react'
import { useAccess } from '@/access/use-access'
import { useSiteSetup, type MeSiteSetup } from '@/api/sites'
import { Button } from '@/components/ui/button'
import { PageLoader } from '@/components/ui/PageLoader'
import { resolveNoSiteEntry, type NoSiteStep } from './no-site-entry-model'

const ACTION_KEYS = {
  company: 'siteSetup.createCompany',
  site: 'siteSetup.createSite',
  assign: 'siteSetup.assignTeam',
} as const

/** AUT-3224: what a user without any site sees instead of a page that needs one. */
export function NoSiteEntry() {
  const { t } = useTranslation(['nav', 'common'])
  const access = useAccess()
  const { data, isError, refetch } = useSiteSetup()

  if (isError) {
    return (
      <div role="alert" className="mx-auto w-full max-w-sm space-y-3 px-3 py-6">
        <p className="text-sm text-muted-foreground">{t('nav:siteSwitcher.sitesLoadFailed')}</p>
        <Button
          type="button"
          variant="outline"
          className="min-h-11"
          data-action-exempt="ui-state"
          onClick={() => void refetch()}
        >
          {t('common:actions.retry')}
        </Button>
      </div>
    )
  }
  if (!data) return <PageLoader />

  const { step, to } = resolveNoSiteEntry(data, access)
  const welcome = step !== 'assign' && to !== null

  return (
    <section aria-labelledby="no-site-title" className="mx-auto w-full max-w-sm space-y-4 px-3 py-6">
      <h1 id="no-site-title" className="text-lg font-semibold tracking-tight">
        {welcome
          ? t('nav:siteSetup.title')
          : t(step === 'assign' ? 'nav:siteSwitcher.noSiteAvailable' : 'nav:siteSetup.pending')}
      </h1>
      {welcome ? <SetupSteps hasLegalEntity={data.hasLegalEntity} /> : null}
      {to ? (
        <Button asChild className="min-h-11 w-full">
          <Link to={to}>{t(`nav:${ACTION_KEYS[step]}`)}</Link>
        </Button>
      ) : (
        <Contact setup={data} />
      )}
    </section>
  )
}

function SetupSteps({ hasLegalEntity }: { hasLegalEntity: MeSiteSetup['hasLegalEntity'] }) {
  const { t } = useTranslation('nav')
  const steps: { id: Exclude<NoSiteStep, 'assign'>; done: boolean }[] = [
    { id: 'company', done: hasLegalEntity },
    { id: 'site', done: false },
  ]
  return (
    <ol className="list-decimal space-y-2 pl-5 text-sm font-medium">
      {steps.map((entry) => (
        <li key={entry.id} className={entry.done ? 'text-muted-foreground' : undefined}>
          {t(`siteSetup.${entry.id}`)}
          {entry.done ? (
            <>
              <Check className="ml-2 inline h-4 w-4 text-success" aria-hidden="true" />
              <span className="sr-only">{t('siteSetup.done')}</span>
            </>
          ) : null}
        </li>
      ))}
    </ol>
  )
}

function Contact({ setup }: { setup: MeSiteSetup }) {
  const { t } = useTranslation('nav')
  const names = setup.contacts.join(', ') || t('siteSetup.contactFallback')
  return <p className="text-sm text-muted-foreground">{t('siteSetup.contact', { names, interpolation: { escapeValue: false } })}</p>
}
