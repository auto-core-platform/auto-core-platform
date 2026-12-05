import { BadRequestException } from '@nestjs/common';
import {
  Prisma,
  WorkshopOrderPurpose,
  WorkshopOrderStatus,
  WorkshopTaskStatus,
} from '@prisma/client';
import { mapWorkshopOrderLoanerBookingSummary } from '../loaner-vehicles/loaner.mapper.js';
import { stripVehicleIdentityResolutionState } from '../vehicle/vehicle-identity.util.js';
import { omitCustomFields } from '../custom-fields/custom-fields.validation.js';

export type WorkshopOrderWithTasks = Prisma.WorkshopOrderGetPayload<{
  include: {
    customer: true;
    vehicle: true;
    tasks: {
      include: {
        line_items: true;
      };
    };
  };
}>;

export type WorkshopOrderWithRelations = WorkshopOrderWithTasks & {
  invoice?: { id: string; invoice_number: string | null } | null;
  loaner_bookings?: Prisma.LoanerBookingGetPayload<{
    include: {
      loaner_vehicle: {
        include: {
          vehicle: { select: { make: true; model: true; plate: true } };
        };
      };
    };
  }>[];
};

export function deriveOrderStatus(taskStatuses: WorkshopTaskStatus[]) {
  if (taskStatuses.length === 0) return WorkshopOrderStatus.INTAKE;
  if (taskStatuses.every((status) => status === WorkshopTaskStatus.DONE)) {
    return WorkshopOrderStatus.COMPLETED;
  }
  if (
    taskStatuses.every((status) => status === WorkshopTaskStatus.NOT_STARTED)
  ) {
    return WorkshopOrderStatus.INTAKE;
  }
  return WorkshopOrderStatus.IN_PROGRESS;
}

export function assertOrderEditable(order: {
  status: WorkshopOrderStatus;
  purpose?: WorkshopOrderPurpose | null;
}) {
  if (order.status === WorkshopOrderStatus.INVOICED) {
    throw new BadRequestException('Workshop order is already invoiced');
  }
  if (
    order.purpose === WorkshopOrderPurpose.STOCK_PREP &&
    order.status === WorkshopOrderStatus.COMPLETED
  ) {
    throw new BadRequestException(
      'Completed stock-prep orders cannot be edited',
    );
  }
}

export function normalizeWorkshopOrder(order: WorkshopOrderWithRelations) {
  const { loaner_bookings, ...rest } = order;
  return {
    ...rest,
    loanerBooking: mapWorkshopOrderLoanerBookingSummary(loaner_bookings ?? []),
    customer: order.customer
      ? omitCustomFields(order.customer)
      : order.customer,
    vehicle: order.vehicle
      ? omitCustomFields(stripVehicleIdentityResolutionState(order.vehicle))
      : order.vehicle,
    tasks:
      order.tasks?.map((task) => ({
        ...task,
        lineItemsVersion: task.line_items_version,
        done: task.status === WorkshopTaskStatus.DONE,
        lineItems:
          task.line_items?.map((line) => ({
            id: line.id,
            type: line.type,
            itemNo: line.item_no,
            description: line.description,
            qty: Number(line.quantity),
            unitPrice: Number(line.unit_price),
            ...(line.gross_unit_price != null
              ? { grossUnitPrice: Number(line.gross_unit_price) }
              : {}),
            catalogItemId: line.catalog_item_id,
            partExecutionStatus: line.part_execution_status,
            laborOperationId: line.labor_operation_id,
            packageVersionId: line.package_version_id ?? null,
            packageGroupId: line.package_group_id ?? null,
            standardAw:
              line.standard_aw != null ? Number(line.standard_aw) : null,
            actualHours:
              line.actual_hours != null ? Number(line.actual_hours) : null,
            internalCostRate:
              line.internal_cost_rate != null
                ? Number(line.internal_cost_rate)
                : null,
          })) ?? [],
      })) ?? [],
  };
}
