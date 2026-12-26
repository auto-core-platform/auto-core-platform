import { NotFoundException } from '@nestjs/common';
import { CustomerType, type Customer } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';
import { viennaIsoDay } from '../vehicle-stock/gewaehrleistung/gewaehrleistung-status.js';
import { dateToDay } from '../vehicle/vehicle-party-date.util.js';
import { suggestBillTo } from '../vehicle/vehicle-party.rules.js';
import { toPartyInterval } from '../vehicle/vehicle-party.writer.js';
import {
  PAYER_PARTY_ROLES,
  resolveOrderPayer,
} from '../invoices/payer/order-payer.js';
import type {
  PayerProposalCustomerDto,
  PayerProposalResponseDto,
} from './dto/workshop-payer-proposal.dto.js';

const PAYER_SELECT = {
  id: true,
  type: true,
  company_name: true,
  first_name: true,
  last_name: true,
  address_street: true,
  address_zip: true,
  address_city: true,
  vat_id: true,
  default_bill_to_customer_id: true,
} as const;

type PayerRow = Pick<Customer, keyof typeof PAYER_SELECT>;

const blank = (value: string | null): boolean => !value?.trim();

/** The company name, or first and last name for a private customer. */
function payerName(row: PayerRow): string {
  return (
    row.company_name?.trim() || `${row.first_name} ${row.last_name}`.trim()
  );
}

/** What a company payer still lacks for a company invoice. A private payer is not asked for either. */
export function collectPayerMissingFields(
  payer: Pick<
    Customer,
    'type' | 'address_street' | 'address_zip' | 'address_city' | 'vat_id'
  >,
): Array<'address' | 'vat_id'> {
  if (payer.type !== CustomerType.COMPANY) {
    return [];
  }
  const missing: Array<'address' | 'vat_id'> = [];
  if (
    [payer.address_street, payer.address_zip, payer.address_city].some(blank)
  ) {
    missing.push('address');
  }
  if (blank(payer.vat_id)) {
    missing.push('vat_id');
  }
  return missing;
}

function toProposalCustomer(row: PayerRow): PayerProposalCustomerDto {
  return {
    customer_id: row.id,
    name: payerName(row),
    missing_fields: collectPayerMissingFields(row),
  };
}

/** What a new order for this vehicle and customer would take as payer, with both stored payers to choose from. */
export async function buildPayerProposal(
  prisma: PrismaService,
  tenantId: string,
  vehicleId: string,
  customerId: string,
  today: string = viennaIsoDay(new Date()),
): Promise<PayerProposalResponseDto> {
  const [vehicle, customer, rows] = await Promise.all([
    prisma.vehicle.findFirst({
      where: { id: vehicleId, tenant_id: tenantId },
      select: { id: true },
    }),
    prisma.customer.findFirst({
      where: { id: customerId, tenant_id: tenantId },
      select: PAYER_SELECT,
    }),
    prisma.vehicleParty.findMany({
      where: {
        tenant_id: tenantId,
        vehicle_id: vehicleId,
        role: { in: PAYER_PARTY_ROLES },
      },
    }),
  ]);
  if (!vehicle) {
    throw new NotFoundException(`Vehicle ${vehicleId} not found`);
  }
  if (!customer) {
    throw new NotFoundException(`Customer ${customerId} not found`);
  }

  const active = suggestBillTo(rows.map(toPartyInterval), today);
  // An ended payer is only named when no other one on the car is valid.
  const ended = active
    ? undefined
    : rows
        .filter((row) => row.valid_to && dateToDay(row.valid_to)! <= today)
        .sort((a, b) => b.valid_to!.getTime() - a.valid_to!.getTime())[0];
  const wanted = [
    active?.customer_id,
    customer.default_bill_to_customer_id,
    ended?.customer_id,
  ].filter((id): id is string => Boolean(id));
  const others = await prisma.customer.findMany({
    where: { tenant_id: tenantId, id: { in: wanted } },
    select: PAYER_SELECT,
  });
  const byId = new Map([...others, customer].map((row) => [row.id, row]));
  const proposal = await resolveOrderPayer(
    prisma,
    tenantId,
    { vehicleId },
    customer,
    today,
  );
  const vehiclePayer = active ? byId.get(active.customer_id) : undefined;
  const customerDefault = byId.get(customer.default_bill_to_customer_id ?? '');
  const endedPayer = ended ? byId.get(ended.customer_id) : undefined;
  return {
    proposed_customer_id: proposal.billToCustomerId,
    source: proposal.source,
    vehicle_payer:
      active && vehiclePayer
        ? { ...toProposalCustomer(vehiclePayer), role: active.role }
        : null,
    customer_default: customerDefault
      ? toProposalCustomer(customerDefault)
      : null,
    expired:
      ended && endedPayer
        ? {
            role: ended.role as 'BILL_TO' | 'LEASING',
            valid_to: dateToDay(ended.valid_to)!,
            name: payerName(endedPayer),
          }
        : null,
  };
}
