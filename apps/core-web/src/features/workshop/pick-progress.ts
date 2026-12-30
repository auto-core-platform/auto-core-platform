import type { WorkshopPickListRow } from '@/api/workshop/picking'

export const PICK_PROGRESS_FILTER_FIELD = 'pickState'

/** Pick progress of an order as the parts desk reads it (nothing, something or all lines staged; AUT-4116: counted by the API). */
export type PickStagingProgress = WorkshopPickListRow['staging']
