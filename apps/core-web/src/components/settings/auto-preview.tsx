import * as React from 'react'
import { useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'

/**
 * Removes `preview` from the address bar so a reload or remount does not start the preview again.
 * Not done through the router: a router navigation remounts the settings page and drops the preview result.
 */
function dropPreviewParam() {
  const url = new URL(window.location.href)
  url.searchParams.delete('preview')
  window.history.replaceState(window.history.state, '', url)
}

/** Renders nothing; runs `start` once when the URL asks for it (`preview=1`) and the export is allowed with a period. */
export function AutoPreview({
  allowed,
  periodReady,
  start,
}: {
  allowed: boolean
  periodReady: boolean
  start: () => Promise<void>
}) {
  const [searchParams] = useSearchParams()
  const { ready: textsReady } = useTranslation(['settings', 'common'], { useSuspense: false })
  const [done, setDone] = React.useState(false)
  const latestStart = React.useRef(start)
  React.useEffect(() => {
    latestStart.current = start
  })
  const ready = searchParams.get('preview') === '1' && allowed && periodReady && textsReady
  React.useEffect(() => {
    if (!ready || done) return
    // Wait a tick: a remount right after mount (the page re-renders its shell) cancels this timer instead of firing twice.
    const timer = window.setTimeout(() => {
      setDone(true)
      dropPreviewParam()
      void latestStart.current()
    }, 0)
    return () => window.clearTimeout(timer)
  }, [ready, done])
  return null
}
