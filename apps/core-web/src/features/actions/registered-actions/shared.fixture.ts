import type { TFunction } from 'i18next'

import { createLegacyDocumentActions } from '@/features/legacy-history/legacy-document-actions'
import { createAuditHistoryAction } from '../audit-history-action'
import {
  createDashboardAddWidgetAction,
  createDashboardResetWidgetsAction,
  createDashboardToggleCardsAction,
} from '../dashboard-actions'
import {
  createAddCurrentListToDashboardAction,
  createDashboardWidgetRemoveAction,
  createSaveCurrentViewAction,
} from '../page-control-actions'
import { createPdfPreviewActions } from '../pdf-preview-actions'
import { createSavedViewActions } from '../saved-view-actions'

const tCommon = ((key: string) => key) as TFunction<'common'>
const tWorkshop = ((key: string) => key) as TFunction<'workshop'>

export const registeredSharedActions = () => [
  createAddCurrentListToDashboardAction(tCommon),
  ...(['customer', 'vehicle', 'invoice', 'workshop_order'] as const).map((record) => createAuditHistoryAction(record, 'History')),
  createDashboardAddWidgetAction(tWorkshop),
  createDashboardResetWidgetsAction(tWorkshop),
  createDashboardToggleCardsAction(tWorkshop, true),
  createDashboardWidgetRemoveAction(tCommon),
  ...Object.values(createLegacyDocumentActions(tCommon)),
  ...createPdfPreviewActions(tCommon),
  createSaveCurrentViewAction(tCommon),
  ...createSavedViewActions(tCommon),
]
