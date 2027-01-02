import { omitCustomFields } from '../custom-fields/custom-fields.validation.js';
import type { WorkshopIntakeService } from '../workshop/workshop-intake.service.js';
import type { WorkshopMechanicFindingService } from '../workshop/workshop-mechanic-finding.service.js';
import type { WorkshopLaborSummary } from '../workshop/workshop-labor-summary.helpers.js';
import { toMcpWorkshopLaborSummary } from './mcp-workshop-order-read.mapper.js';

/** AUT-4905: agents see the preferred phone number only, not the further ones and their notes. */
export function withoutFurtherPhones<
  T extends { customer?: { further_phones?: unknown } | null },
>(order: T): T {
  if (!order.customer) return order;
  const customer = { ...order.customer };
  delete customer.further_phones;
  return { ...order, customer };
}

export function readWorkshopOrderWithMechanicFindings<
  T extends { labor_summary: WorkshopLaborSummary },
>(order: T, mechanicFindings: unknown[]) {
  return {
    ...order,
    labor_summary: toMcpWorkshopLaborSummary(order.labor_summary),
    mechanic_findings: mechanicFindings,
  };
}

export async function loadMcpWorkshopOrderWithMechanicFindings(
  workshopOrderId: string,
  workshopIntake: WorkshopIntakeService,
  mechanicFindings: WorkshopMechanicFindingService,
) {
  const order = await workshopIntake.findOne(workshopOrderId);
  const findings = await mechanicFindings.listForOrder(workshopOrderId);
  return readWorkshopOrderWithMechanicFindings(
    // AUT-4283: custom fields are no part of what MCP clients may read.
    omitCustomFields(withoutFurtherPhones(order)),
    findings.data,
  );
}
