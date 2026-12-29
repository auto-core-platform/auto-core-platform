import {
  Prisma,
  WorkshopLineItemType,
  WorkshopPartLineExecutionStatus,
} from '@prisma/client';

/**
 * AUT-4089: a PART line without a catalog article that still waits for the parts desk, whoever wrote it: the
 * service advisor (no execution status) or a mechanic (REQUESTED). Excluded lines and standard fees are not parts
 * to hand out. Callers add the tenant scope.
 */
export const OPEN_FREE_PART_LINE_WHERE = {
  type: WorkshopLineItemType.PART,
  catalog_item_id: null,
  pick_excluded: false,
  standard_fee_id: null,
  quantity: { gt: 0 },
  OR: [
    { part_execution_status: null },
    { part_execution_status: WorkshopPartLineExecutionStatus.REQUESTED },
  ],
} satisfies Prisma.WorkshopTaskLineItemWhereInput;
