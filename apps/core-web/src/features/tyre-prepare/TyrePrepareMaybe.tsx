import type { ComponentProps } from 'react'
import { useTranslation } from 'react-i18next'

import { TyrePrepareRows } from './TyrePrepareRows'

/** Collapsed: stored wheels of visits without a tyre reason (AUT-4163). */
export function TyrePrepareMaybe(props: ComponentProps<typeof TyrePrepareRows>) {
  const { t } = useTranslation('inventory')
  if (props.items.length === 0) return null

  return (
    <details data-testid="prepare-maybe">
      <summary className="flex min-h-11 cursor-pointer items-center text-sm font-medium">
        {t('tyreStorage.prepare.maybeTitle', { count: props.items.length })}
      </summary>
      <div className="pt-2">
        <TyrePrepareRows {...props} />
      </div>
    </details>
  )
}
