import { WorkshopLineItemType } from '@prisma/client';

/** Workshop line id -> line type: the stable origin of an invoice line. */
export type LineTypeIndex = Map<string, WorkshopLineItemType>;

export function indexLineTypes(
  tasks: Array<{
    line_items: Array<{ id: string; type: WorkshopLineItemType }>;
  }>,
): LineTypeIndex {
  const index: LineTypeIndex = new Map();
  for (const task of tasks) {
    for (const line of task.line_items) index.set(line.id, line.type);
  }
  return index;
}

type ClassifiableLine = {
  workshop_task_line_item_id: string | null;
  is_shop_supplies: boolean;
};

/**
 * Type of an invoice line from the workshop line it references; never from text or
 * revenue group. The shop-supplies surcharge counts as fee; other lines without a
 * workshop line (manual lines) count as parts.
 */
export function invoiceLineType(
  item: ClassifiableLine,
  index: LineTypeIndex,
): WorkshopLineItemType {
  // The automatic shop-supplies surcharge has no workshop line; a structural flag types it.
  if (item.is_shop_supplies) return WorkshopLineItemType.FEE;
  return (
    (item.workshop_task_line_item_id
      ? index.get(item.workshop_task_line_item_id)
      : undefined) ?? WorkshopLineItemType.PART
  );
}
