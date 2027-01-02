import {
  type Prisma,
  type WorkshopPartLineExecutionStatus,
  WorkshopOrderStatus,
} from '@prisma/client';

/** AUT-3915: order columns the intake of an appointment may change and taking it back restores. */
const RESTORED_COLUMNS = {
  reported_issue: true,
  notes: true,
  odometer: true,
  fuel_level: true,
  odometer_unreadable: true,
  fuel_level_unreadable: true,
  pickup_promised_at: true,
  callback_phone: true,
  approval_limit_cents: true,
  key_tag: true,
  bill_to_customer_id: true,
  default_cost_bearer: true,
  approver_kind: true,
  approver_customer_id: true,
  payer_order_number: true,
  payer_approval_number: true,
  payer_approval_limit_cents: true,
  payer_approval_date: true,
  payer_approval_name: true,
  payer_approval_recorded_at: true,
  payer_approval_document_bucket: true,
  payer_approval_document_key: true,
  payer_approval_document_name: true,
  reschedule_notice_from_start_at: true,
  bay_id: true,
  mechanic_id: true,
  scheduled_start_at: true,
  scheduled_end_at: true,
  bring_at: true,
  bring_at_manual: true,
  customer_waits: true,
  key_drop: true,
  custom_fields: true,
} satisfies Prisma.WorkshopOrderSelect;

type RestoredColumns = Prisma.WorkshopOrderGetPayload<{
  select: typeof RESTORED_COLUMNS;
}>;

export type IntakeSnapshot = {
  takenAt: string;
  /** Dates are stored as ISO strings; Prisma takes them back as they are. */
  order: {
    [
      K in Exclude<keyof RestoredColumns, 'custom_fields'>
    ]: RestoredColumns[K] extends Date | null
      ? string | null
      : RestoredColumns[K];
    // Snapshots taken before AUT-4283 hold none; then the order keeps its own.
  } & { custom_fields?: Prisma.InputJsonObject };
  vehicleMileage: number | null;
  /** Part lines that were still waiting for the car, as planned; intake reserves them. */
  deferredLines: {
    id: string;
    workshop_task_id: string;
    quantity: string;
    part_execution_status: WorkshopPartLineExecutionStatus | null;
    line_discount_value: string | null;
  }[];
  /** AUT-4906: the adviser the intake filled in; taking it back clears only this person. */
  filledServiceAdvisorId?: string;
};

/** Reads the appointment as it is, before the intake writes anything. */
export async function captureIntakeSnapshot(
  tx: Prisma.TransactionClient,
  target: {
    tenantId: string;
    siteId: string;
    orderId: string;
    vehicleId: string;
  },
): Promise<Prisma.InputJsonValue | null> {
  const { tenantId, siteId, orderId, vehicleId } = target;
  const order = await tx.workshopOrder.findFirst({
    where: {
      id: orderId,
      tenant_id: tenantId,
      site_id: siteId,
      status: WorkshopOrderStatus.SCHEDULED,
    },
    select: RESTORED_COLUMNS,
  });
  if (!order) return null;
  const vehicle = await tx.vehicle.findFirst({
    where: { id: vehicleId, tenant_id: tenantId },
    select: { mileage: true },
  });
  const deferred = await tx.workshopTaskLineItem.findMany({
    where: {
      tenant_id: tenantId,
      deferred_part_reservation: true,
      workshop_task: { workshop_order_id: orderId },
    },
    select: {
      id: true,
      workshop_task_id: true,
      quantity: true,
      part_execution_status: true,
      line_discount_value: true,
    },
  });
  return JSON.parse(
    JSON.stringify({
      takenAt: new Date().toISOString(),
      order,
      vehicleMileage: vehicle?.mileage ?? null,
      deferredLines: deferred,
    }),
  ) as Prisma.InputJsonValue;
}
