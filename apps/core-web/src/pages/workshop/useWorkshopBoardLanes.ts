import * as React from 'react'
import { useTranslation } from 'react-i18next'
import type { BoardOrder, WorkshopResourcesResponse } from '@/api/workshop'
import type { BoardViewMode } from '@/components/workshop/BoardViewToggle'
import {
  buildWorkshopBoardColumns,
  buildWorkshopBoardStatusColumns,
  pickBoardResources,
  sortColumnsByPartsWait,
  type WorkshopBoardColumnModel,
} from './workshop-board-model'
import { useNowMinute } from './useNowMinute'

/** Lanes of the current view: resource lanes (mechanic, bay) or the five status lanes, with translated labels. */
export function useWorkshopBoardLanes(
  viewMode: BoardViewMode,
  resourcesData: WorkshopResourcesResponse | undefined,
  orders: BoardOrder[],
  canAssign: boolean,
  partsWaiting: boolean,
) {
  const { t } = useTranslation('workshop')
  // Orders turn overdue while the board is open, so the order of the lanes follows the clock.
  const nowMs = useNowMinute()
  return React.useMemo(() => {
    const isStatusView = viewMode === 'status'
    const resources = pickBoardResources(resourcesData, viewMode)
    const columns: WorkshopBoardColumnModel[] = isStatusView
      ? buildWorkshopBoardStatusColumns(orders, (id) => t(`board.statusColumns.${id}`), nowMs)
      : buildWorkshopBoardColumns(viewMode, resources, orders, t('board.unassigned'), t('board.reassign.title'), nowMs)
    return {
      resources,
      columns: sortColumnsByPartsWait(columns, partsWaiting),
      // The status view only shows orders; the resource views also need resources and the assign permission.
      showEmptyResources: !isStatusView && resources.length === 0,
      lanesAssignable: canAssign && !isStatusView,
    }
  }, [viewMode, resourcesData, orders, canAssign, partsWaiting, t, nowMs])
}
