import { useEffect, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { PageLoader } from '@/components/ui/PageLoader'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { buttonVariants } from '@/components/ui/button'
import { fetchBookingProfile, PublicBookingError } from '@/api/public-online-booking'
import type { PublicBookingProfile } from '@/api/public-online-booking'
import { BookingPhoneLink } from '@/features/public-booking/BookingPhoneLink'
import { BookingFlow } from '@/features/public-booking/BookingFlow'
import { formatBookingAddress } from '@/features/public-booking/booking-address'
import { ensureMeta } from './ensure-meta'
import { ensureNamespaceLoaded, i18n } from '@/lib/i18n'

type PageState =
  { kind: 'loading' } | { kind: 'notFound' } | { kind: 'error' } | { kind: 'ready'; profile: PublicBookingProfile }

function usePublicBookingMeta(ready: boolean, title: string) {
  useEffect(() => {
    if (!ready) return
    const previousTitle = document.title
    document.title = title
    const removeRobots = ensureMeta('robots', 'noindex, nofollow')
    const removeReferrer = ensureMeta('referrer', 'no-referrer')
    return () => {
      document.title = previousTitle
      removeRobots()
      removeReferrer()
    }
  }, [ready, title])
}

function useBookingProfile(slug: string, enabled: boolean, attempt: number): PageState {
  const [state, setState] = useState<PageState>({ kind: 'loading' })
  useEffect(() => {
    if (!enabled) return
    const controller = new AbortController()
    setState({ kind: 'loading' })
    fetchBookingProfile(slug, controller.signal).then(
      (profile) => {
        if (!controller.signal.aborted) setState({ kind: 'ready', profile })
      },
      (error: unknown) => {
        if (controller.signal.aborted) return
        setState(error instanceof PublicBookingError && error.status === 404 ? { kind: 'notFound' } : { kind: 'error' })
      },
    )
    return () => controller.abort()
  }, [slug, enabled, attempt])
  return state
}

/** The site's name, if it says more than the legal entity's, and the address. */
function siteLine(profile: PublicBookingProfile): string {
  const site = profile.siteName === profile.workshopName ? '' : profile.siteName
  return [site, formatBookingAddress(profile)].filter(Boolean).join(' · ')
}

/** Workshop identity first (initial, name, address, phone), then the page title. */
function BookingHeader({ profile }: { profile: PublicBookingProfile }) {
  const { t } = useTranslation('workshop')
  const line = siteLine(profile)
  const initial = profile.workshopName.trim().charAt(0).toUpperCase() || '?'
  return (
    <header className='space-y-4 border-b border-border/60 pb-5'>
      <div className='flex items-center gap-3'>
        <span
          aria-hidden='true'
          className='flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-primary text-lg font-semibold text-primary-foreground'
        >
          {initial}
        </span>
        <div className='min-w-0'>
          <p className='break-words font-semibold leading-tight text-foreground'>{profile.workshopName}</p>
          {line && <p className='break-words text-sm text-muted-foreground'>{line}</p>}
        </div>
      </div>
      <div className='flex flex-wrap items-baseline justify-between gap-x-4'>
        <h1 className='min-w-0 break-words text-2xl font-semibold tracking-tight'>{t('publicBooking.title')}</h1>
        <BookingPhoneLink phone={profile.phone} className='text-sm' />
      </div>
    </header>
  )
}

/**
 * Public booking page for one site. It renders outside AuthProvider and the app shell: no session, no app chrome,
 * no Cmd+K. An unknown slug and a disabled flag are the same 404 page, never a login wall or an empty calendar.
 */
export function PublicBookingPage({ slug }: { slug: string }) {
  const { t } = useTranslation('workshop')
  const [localeReady, setLocaleReady] = useState(() => i18n.hasResourceBundle(i18n.language, 'workshop'))
  const [attempt, setAttempt] = useState(0)
  const state = useBookingProfile(slug, localeReady, attempt)

  useEffect(() => {
    if (localeReady) return
    void ensureNamespaceLoaded('workshop').then(() => setLocaleReady(true))
  }, [localeReady])
  usePublicBookingMeta(localeReady, t('publicBooking.pageTitle'))

  if (!localeReady) return <PageLoader />

  return (
    <main className='min-h-dvh bg-background px-4 pt-4 text-foreground sm:bg-muted/40 sm:py-10'>
      <div className='mx-auto w-full max-w-xl min-w-0 pb-6 sm:rounded-2xl sm:border sm:border-border/80 sm:bg-card sm:px-8 sm:py-8 sm:shadow-sm'>
        {state.kind === 'loading' && (
          <p className='flex items-center gap-2 text-sm text-muted-foreground' role='status'>
            <Loader2 className='h-4 w-4 animate-spin' />
            {t('publicBooking.loading')}
          </p>
        )}
        {state.kind === 'notFound' && (
          <div role='alert' data-testid='booking-not-found' className='space-y-1 py-10 text-center'>
            <h1 className='text-xl font-semibold'>{t('publicBooking.notFoundTitle')}</h1>
            <div className='text-sm text-muted-foreground'>{t('publicBooking.notFound')}</div>
          </div>
        )}
        {state.kind === 'error' && (
          <Alert variant='destructive'>
            <AlertDescription className='space-y-2'>
              <p>{t('publicBooking.loadFailed')}</p>
              <button
                type='button'
                className={buttonVariants({ variant: 'outline' })}
                onClick={() => setAttempt((value) => value + 1)}
              >
                {t('publicBooking.retry')}
              </button>
            </AlertDescription>
          </Alert>
        )}
        {state.kind === 'ready' && (
          <div className='space-y-6'>
            <BookingHeader profile={state.profile} />
            <BookingFlow slug={slug} profile={state.profile} />
          </div>
        )}
      </div>
    </main>
  )
}
