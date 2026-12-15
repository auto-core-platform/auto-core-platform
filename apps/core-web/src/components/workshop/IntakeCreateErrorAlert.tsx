import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import type { IntakeCreateError } from './intake-create-error'

type Props = {
  error: IntakeCreateError | null
  onRetry: () => void
}

/**
 * The reason a refused create gives, kept in the open dialog; focused so the keyboard never falls back to the page body.
 * A field-bound reason (fuel level) sits at its field instead; only a lost connection or a 5xx offers a retry, a refused 4xx never.
 */
export function IntakeCreateErrorAlert({ error, onRetry }: Props) {
  const { t } = useTranslation('workshop')
  const containerRef = useRef<HTMLDivElement>(null)
  const text = error?.text
  useEffect(() => {
    containerRef.current?.scrollIntoView?.({ block: 'nearest' })
    containerRef.current?.focus({ preventScroll: true })
  }, [text])
  if (!error || error.fuelLevel) return null
  return (
    <div ref={containerRef} tabIndex={-1} data-testid="intake-create-error" className="scroll-mt-16 outline-none">
      <Alert variant="destructive" role="alert">
        <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
          <span>{error.text}</span>
          {error.retryable ? (
            <Button type="button" variant="outline" className="min-h-11" onClick={onRetry}>
              {t('orderIntake.retryCreate')}
            </Button>
          ) : null}
        </AlertDescription>
      </Alert>
    </div>
  )
}
