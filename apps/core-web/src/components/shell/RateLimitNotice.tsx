import * as React from 'react'
import { useTranslation } from 'react-i18next'

import { useRateLimitWaitEnd } from '@/api/rate-limit-wait'

const secondsUntil = (end: number) => Math.max(1, Math.ceil((end - Date.now()) / 1000))

function Countdown({ end }: { end: number }) {
  const { t } = useTranslation('common')
  const [seconds, setSeconds] = React.useState(() => secondsUntil(end))

  React.useEffect(() => {
    const timer = window.setInterval(() => setSeconds(secondsUntil(end)), 1000)
    return () => window.clearInterval(timer)
  }, [end])

  return (
    <div
      role="status"
      className="fixed inset-x-0 top-0 z-[100] border-b bg-background px-4 py-3 text-center text-sm font-medium text-foreground shadow-md"
    >
      {t('shell.rateLimited', { seconds })}
    </div>
  )
}

/** AUT-4434: shown on top of whatever the page renders while a sign-in call waits out a 429. */
export function RateLimitNotice() {
  const end = useRateLimitWaitEnd()
  return end === null ? null : <Countdown key={end} end={end} />
}
