import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'

type Props = {
  actor: string | null
  /** The new values could not be loaded: nothing is shown as current, nothing as merged. */
  loadFailed: boolean
  /** The stored value of each field somebody else changed. */
  values?: Array<{ label: string; value: string | null | undefined }>
  hint: string
}

/** "Changed meanwhile by …" with the new values (AUT-3701). */
export function VendorConflictNotice({ actor, loadFailed, values = [], hint }: Props) {
  const { t } = useTranslation('finance')
  const ref = useRef<HTMLDivElement>(null)
  // In a long dialog the notice would otherwise appear outside the visible part.
  // Block body: newer browsers return a Promise here, which React would call as the cleanup.
  useEffect(() => {
    ref.current?.scrollIntoView?.({ block: 'nearest' })
  }, [])
  return (
    <div ref={ref} role='alert' data-testid='vendor-conflict' data-vendor-conflict='' className='grid gap-1 break-words rounded-md border border-destructive p-3 text-sm'>
      <p className='font-medium text-destructive'>
        {t('vendors.detail.conflict.title', { actor: actor ?? t('vendors.detail.conflict.unknownActor') })}
      </p>
      {(loadFailed ? [] : values).map(({ label, value }) => (
        <p key={label}>
          {t('vendors.detail.conflict.current', { field: label, value: value || t('vendors.detail.conflict.empty') })}
        </p>
      ))}
      <p className='text-muted-foreground'>{loadFailed ? t('vendors.detail.conflict.loadFailed') : hint}</p>
    </div>
  )
}
