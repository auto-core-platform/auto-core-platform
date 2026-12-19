import { knownVehicleYear } from '../vehicle/vehicle-incomplete.util.js';
import {
  CustomerType,
  WorkshopOrderPurpose,
  WorkshopOrderStatus,
} from '@prisma/client';
import type { AgentProposalWorkshopOrderSummaryDto } from './dto/agent-proposal.dto.js';

export interface WorkshopOrderCustomerNameSource {
  type: CustomerType;
  company_name: string | null;
  first_name: string;
  last_name: string;
}

/** Shape of a workshop order row as selected for proposal read context. */
export interface WorkshopOrderSummarySource {
  id: string;
  order_number: string;
  customer_id: string | null;
  vehicle_id: string | null;
  site_id: string | null;
  status: WorkshopOrderStatus;
  purpose?: WorkshopOrderPurpose | null;
  site: { name: string } | null;
  customer: WorkshopOrderCustomerNameSource | null;
  vehicle: {
    plate: string | null;
    year: number;
    make: string;
    model: string;
  };
}

export function toWorkshopOrderSummary(
  order: WorkshopOrderSummarySource,
  activeSiteId: string | null,
): AgentProposalWorkshopOrderSummaryDto {
  const vehicleDescription = [
    knownVehicleYear(order.vehicle.year)?.toString() ?? '',
    order.vehicle.make,
    order.vehicle.model,
  ]
    .map((part) => part.trim())
    .filter(Boolean)
    .join(' ');
  return {
    id: order.id,
    order_number: order.order_number.trim() || null,
    customer_id: order.customer ? order.customer_id : null,
    customer_name: formatCustomerName(order.customer),
    vehicle_id: order.vehicle_id,
    vehicle_registration: order.vehicle.plate?.trim() || null,
    vehicle_description: vehicleDescription || null,
    site_name: order.site?.name ?? null,
    site_id: order.site_id ?? null,
    in_active_site: !order.site_id || order.site_id === activeSiteId,
    is_locked: isOrderLocked(order),
  };
}

export function formatCustomerName(
  customer: WorkshopOrderCustomerNameSource | null,
): string | null {
  if (!customer) {
    return null;
  }
  const companyName = customer.company_name?.trim();
  if (customer.type === CustomerType.COMPANY && companyName) {
    return companyName;
  }
  return `${customer.first_name} ${customer.last_name}`.trim() || null;
}

/** Mirrors `assertOrderEditable`: invoiced, cancelled and completed stock-prep orders take no new lines. */
function isOrderLocked(
  order: Pick<WorkshopOrderSummarySource, 'status' | 'purpose'>,
): boolean {
  return (
    order.status === WorkshopOrderStatus.INVOICED ||
    order.status === WorkshopOrderStatus.CANCELLED ||
    (order.purpose === WorkshopOrderPurpose.STOCK_PREP &&
      order.status === WorkshopOrderStatus.COMPLETED)
  );
}
