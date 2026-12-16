import {
  WorkshopLineItemType,
  WorkshopPartLineExecutionStatus,
} from '@prisma/client';

export function resolveWorkshopLineItemType(
  value: string,
): WorkshopLineItemType {
  if (value === WorkshopLineItemType.LABOR) {
    return WorkshopLineItemType.LABOR;
  }
  if (value === WorkshopLineItemType.PART) {
    return WorkshopLineItemType.PART;
  }
  if (value === WorkshopLineItemType.FEE) {
    return WorkshopLineItemType.FEE;
  }
  return WorkshopLineItemType.PART;
}

export function partExecutionStatusForNewLine(
  type: WorkshopLineItemType,
  catalogItemId?: string | null,
): WorkshopPartLineExecutionStatus | null {
  if (
    type === WorkshopLineItemType.PART &&
    catalogItemId != null &&
    catalogItemId !== ''
  ) {
    return WorkshopPartLineExecutionStatus.PENDING_PICK;
  }
  return null;
}
