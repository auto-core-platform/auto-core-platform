import * as React from 'react'
import { useTranslation } from 'react-i18next'
import type { BoardOrder } from '@/api/workshop'
import type { BoardViewMode } from '@/components/workshop/BoardViewToggle'
import {
  buildWorkshopBoardColumns,
  buildWorkshopBoardStatusColumns,
  type WorkshopBoardColumnModel,
} from './workshop-board-model'

type BoardResource = { id: string; name: string }

/** Lanes of the current view: resource lanes (mechanic, bay) or the five status lanes, with translated labels. */
export function useWorkshopBoardLanes(
  viewMode: BoardViewMode,
  resourcesData: { mechanics: BoardResource[]; bays: BoardResource[] } | undefined,
  orders: BoardOrder[],
  canAssign: boolean,
) {
  const { t } = useTranslation('workshop')
  return React.useMemo(() => {
    const isStatusView = viewMode === 'status'
    const resources = laneResources(viewMode, resourcesData)
    const columns: WorkshopBoardColumnModel[] = isStatusView
      ? buildWorkshopBoardStatusColumns(orders, (id) => t(`board.statusColumns.${id}`))
      : buildWorkshopBoardColumns(viewMode, resources, orders, t('board.unassigned'), t('board.reassign.title'))
    return {
      resources,
      columns,
      // The status view only shows orders; the resource views also need resources and the assign permission.
      showEmptyResources: !isStatusView && resources.length === 0,
      lanesAssignable: canAssign && !isStatusView,
    }
  }, [viewMode, resourcesData, orders, canAssign, t])
}

function laneResources(
  viewMode: BoardViewMode,
  resourcesData: { mechanics: BoardResource[]; bays: BoardResource[] } | undefined,
): BoardResource[] {
  if (viewMode === 'mechanic') return resourcesData?.mechanics ?? []
  if (viewMode === 'bay') return resourcesData?.bays ?? []
  return []
}
