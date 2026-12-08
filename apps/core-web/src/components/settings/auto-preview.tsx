import * as React from 'react'
import { useSearchParams } from 'react-router-dom'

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
  const [done, setDone] = React.useState(false)
  const latestStart = React.useRef(start)
  React.useEffect(() => {
    latestStart.current = start
  })
  const ready = searchParams.get('preview') === '1' && allowed && periodReady
  React.useEffect(() => {
    if (!ready || done) return
    setDone(true)
    void latestStart.current()
  }, [ready, done])
  return null
}
