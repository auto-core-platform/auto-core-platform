import { NotFoundException } from '@nestjs/common';
import { Prisma, WorkshopTaskStatus } from '@prisma/client';
import { laborLineHours } from '../common/labor/labor-line-hours.js';
import { viennaToday } from '../finance/receivables/receivables-bucket.js';
import type {
  WarrantyClaimData,
  WarrantyFieldContext,
} from './warranty-claim.data.js';
import type { WarrantyBrandConfig } from './warranty-field.catalog.js';

/** A claim with what the field logic reads beside it: lines with their task, order and vehicle. */
export function warrantyContextInclude(tenantId: string) {
  const firstWork = {
    where: { tenant_id: tenantId },
    orderBy: { started_at: 'asc' },
    take: 1,
    select: { started_at: true },
  } satisfies Prisma.LaborEntryFindManyArgs;
  return {
    lines: {
      where: { tenant_id: tenantId },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      include: {
        workshop_task_line_item: {
          select: {
            is_fixed_price: true,
            standard_aw: true,
            workshop_task: {
              select: {
                id: true,
                status: true,
                status_changed_at: true,
                mechanic: { select: { name: true } },
                labor_entries: firstWork,
              },
            },
          },
        },
      },
    },
    tasks: { where: { tenant_id: tenantId }, select: { status: true } },
    workshop_order: {
      select: {
        order_number: true,
        odometer: true,
        mechanic: { select: { name: true } },
        service_advisor: { select: { name: true } },
        check_in: { select: { completed_at: true } },
        vehicle: {
          select: {
            vin: true,
            first_registration_date: true,
            make_brand_id: true,
          },
        },
      },
    },
  } satisfies Prisma.WarrantyClaimInclude;
}

export type WarrantyContextRow = Prisma.WarrantyClaimGetPayload<{
  include: ReturnType<typeof warrantyContextInclude>;
}>;

type Db = Prisma.TransactionClient;

export async function loadWarrantyContextRow(
  db: Db,
  tenantId: string,
  orderId: string,
  claimId: string,
): Promise<WarrantyContextRow> {
  const row = await db.warrantyClaim.findFirst({
    where: { id: claimId, tenant_id: tenantId, workshop_order_id: orderId },
    include: warrantyContextInclude(tenantId),
  });
  if (!row) throw new NotFoundException(`Warranty claim ${claimId} not found`);
  return row;
}

/** The setting of the vehicle's brand as it is now. Null: the brand has none. */
export async function loadBrandConfig(
  db: Db,
  tenantId: string,
  brandId: number | null | undefined,
): Promise<WarrantyBrandConfig | null> {
  if (!brandId) return null;
  const setting = await db.warrantyBrandSetting.findFirst({
    where: { tenant_id: tenantId, brand_id: brandId },
    select: { config: true },
  });
  return (setting?.config ?? null) as WarrantyBrandConfig | null;
}

function claimTasks(row: WarrantyContextRow) {
  return row.lines.map((line) => line.workshop_task_line_item.workshop_task);
}

/** Whether work of the claim is finished, which is when the car may leave. */
export function hasFinishedTask(row: WarrantyContextRow): boolean {
  return [...claimTasks(row), ...row.tasks].some(
    (task) => task.status === WorkshopTaskStatus.DONE,
  );
}

function day(value: Date | null | undefined): string {
  return value ? viennaToday(value) : '';
}

/** When work first started on the claim's tasks, else when the car was checked in. */
function repairStart(row: WarrantyContextRow): Date | null | undefined {
  const started = claimTasks(row).flatMap((task) =>
    task.labor_entries.map((entry) => entry.started_at.getTime()),
  );
  return started.length
    ? new Date(Math.min(...started))
    : row.workshop_order.check_in?.completed_at;
}

function knownValues(row: WarrantyContextRow, advisor: string) {
  const order = row.workshop_order;
  const tasks = claimTasks(row);
  // Mechanic precedence: the task's, else the order's.
  const names = tasks
    .map((task) => (task.mechanic ?? order.mechanic)?.name ?? '')
    .filter(Boolean);
  const finished = tasks
    .filter((task) => task.status === WorkshopTaskStatus.DONE)
    .map((task) => task.status_changed_at.getTime());
  return {
    vin: order.vehicle?.vin ?? '',
    // A calendar day stored as UTC midnight, so it is cut and not converted.
    firstRegistration:
      order.vehicle?.first_registration_date?.toISOString().slice(0, 10) ?? '',
    orderNumber: order.order_number,
    mileage: order.odometer?.toString() ?? '',
    technician: [...new Set(names)].join(', '),
    // AUT-4906: the advisor of the order, else the signed-in user.
    advisor: order.service_advisor?.name ?? advisor,
    repairStart: day(repairStart(row)),
    repairEnd: finished.length ? day(new Date(Math.max(...finished))) : '',
  };
}

/** Photos of the repair: images of the order or of the claim's tasks, not those of the check-in. */
async function countPhotos(
  db: Db,
  tenantId: string,
  orderId: string,
  row: WarrantyContextRow,
): Promise<number> {
  return db.workshopMedia.count({
    where: {
      tenant_id: tenantId,
      workshop_order_id: orderId,
      check_in_id: null,
      mime_type: { startsWith: 'image/' },
      OR: [
        { workshop_task_id: null },
        { workshop_task_id: { in: claimTasks(row).map((task) => task.id) } },
      ],
    },
  });
}

export async function buildWarrantyContext(
  db: Db,
  tenantId: string,
  row: WarrantyContextRow,
  advisor: string,
): Promise<WarrantyFieldContext> {
  return {
    known: knownValues(row, advisor),
    data: (row.claim_data ?? {}) as WarrantyClaimData,
    lines: row.lines.map((line) => ({
      workshopTaskLineItemId: line.workshop_task_line_item_id,
      lineType: line.line_type,
      itemNo: line.item_no,
      description: line.description,
      quantity: line.quantity,
      // AUT-4352: a fixed-price labour line counts units; the claim reports its hours.
      ...(line.workshop_task_line_item?.is_fixed_price
        ? {
            hours: laborLineHours({
              ...line.workshop_task_line_item,
              quantity: line.quantity,
            }),
          }
        : {}),
      netAmount: line.net_amount,
    })),
    causingPartLineItemId: row.causing_part_line_item_id,
    mainLabourLineItemId: row.main_labour_line_item_id,
    complaint: row.complaint,
    causeCorrection: row.cause_correction,
    claimedAmountNet: row.claimed_amount_net,
    photoCount: await countPhotos(db, tenantId, row.workshop_order_id, row),
  };
}
