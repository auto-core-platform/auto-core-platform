import { useTranslation } from 'react-i18next'
import type { LaborResolvedHint } from './labor-resolution'

/** One short line, shown only when a fitment time or price group applied. */
export function StagedLaborHint({ draft }: { draft: { hint?: LaborResolvedHint | null } | null }) {
  const { t } = useTranslation('workshop')
  const hint = draft?.hint
  if (!hint) return null
  return (
    <p className='mt-1 text-xs text-muted-foreground'>{t(`taskLineEditor.resolvedHint.${hint}`)}</p>
  )
}
