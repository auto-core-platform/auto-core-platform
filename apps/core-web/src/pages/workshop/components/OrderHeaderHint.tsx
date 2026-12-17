import { useTranslation } from 'react-i18next'
import { AlertTriangle, Globe } from 'lucide-react'
import type { CatalogSearchSession } from '@/features/workshop/catalog-source-copy'
import { deriveHeaderHint } from '@/features/workshop/header-hint'

/** Anchors of the home places the header hint points to. */
export const REPAIR_TASKS_ANCHOR_ID = 'order-repair-tasks'
export const ORDER_INFO_ANCHOR_ID = 'order-info'

/**
 * The one hint of the work order header (AUT-2721): a short pointer to where the full hint lives, chosen by
 * `deriveHeaderHint`. An in-page jump, so a link and not a registered action. Renders nothing without a hint.
 */
export function OrderHeaderHint({
  catalogSearchSession,
  hasOnlineRequest,
}: {
  catalogSearchSession?: CatalogSearchSession
  hasOnlineRequest: boolean
}) {
  const { t } = useTranslation('workshop')
  const hint = deriveHeaderHint({ catalogSearchSession, hasOnlineRequest })
  if (!hint) return null
  const isCatalog = hint.kind === 'CATALOG_BLOCKING'
  const Icon = isCatalog ? AlertTriangle : Globe
  const target = isCatalog ? REPAIR_TASKS_ANCHOR_ID : ORDER_INFO_ANCHOR_ID
  const text = isCatalog ? t('orderHeader.headerHint.catalog') : t('orderHeader.headerHint.onlineRequest')
  const action = isCatalog ? t('orderHeader.headerHint.catalogAction') : t('orderHeader.headerHint.onlineRequestAction')

  return (
    <a
      href={`#${target}`}
      data-testid="order-header-hint"
      data-hint-kind={hint.kind}
      className="inline-flex min-h-11 min-w-0 items-center gap-1.5 rounded-sm text-xs font-medium underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:min-h-0"
    >
      <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden />
      <span className="min-w-0 break-words">
        {text} · {action}
      </span>
    </a>
  )
}
