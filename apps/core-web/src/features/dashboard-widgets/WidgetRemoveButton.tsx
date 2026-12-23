import { X } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { lineRemoveChildId } from '@/features/actions/page-control-actions'
import { RegistryActionByIdButton } from '@/features/actions/RegistryActionButton'
import type { WidgetRemoval } from './use-widget-removal'

/** The X of a widget card: the registry child action of that widget. */
export function WidgetRemoveButton({
  removal,
  widgetId,
  className,
}: {
  removal: WidgetRemoval
  widgetId: string
  className?: string
}) {
  const { t } = useTranslation('common')
  // The same label as in Cmd+K, so same-named widgets stay apart.
  const name = removal.record.lines.find((line) => line.key === widgetId)?.label ?? ''
  return (
    <RegistryActionByIdButton
      definitions={removal.definitions}
      actionId={lineRemoveChildId(ENTITY_ACTION_IDS.dashboardWidgetRemove, widgetId)}
      record={removal.record}
      runContext={removal.context}
      access={removal.access}
      variant="ghost"
      size="icon"
      label=""
      icon={X}
      iconClassName="mr-0"
      className={className}
      aria-label={t('dashboard.removeWidgetAria', { name })}
    />
  )
}
