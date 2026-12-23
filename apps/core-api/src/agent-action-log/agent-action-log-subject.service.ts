import { Injectable } from '@nestjs/common';
import { formatCustomerName } from '../agent-proposal/agent-proposal-order-summary.js';
import {
  isPlainRecord,
  WORKSHOP_ORDER_ID_KEYS,
} from '../agent-proposal/agent-proposal-payload.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SiteContextService } from '../site/site-context.service.js';
import type {
  AgentActionLogResponseDto,
  AgentActionSubjectDto,
  AgentActionSubjectRefDto,
} from './dto/index.js';

type SubjectIds = {
  orderId: string | null;
  customerId: string | null;
  vehicleId: string | null;
};

type OrderRecord = {
  id: string;
  order_number: string;
  customer_id: string | null;
  vehicle_id: string | null;
};

const ENTITY_ID_KEY: Record<string, keyof SubjectIds> = {
  WorkshopOrder: 'orderId',
  Customer: 'customerId',
  Vehicle: 'vehicleId',
};

/** Actions whose result id is the record they created. */
const CREATED_ID_KEY: Record<string, keyof SubjectIds> = {
  'workshop_order.create': 'orderId',
  'customer.create': 'customerId',
  'vehicle.create': 'vehicleId',
};

function readString(record: unknown, keys: readonly string[]): string | null {
  if (!isPlainRecord(record)) return null;
  for (const key of keys) {
    const value = record[key];
    if (typeof value === 'string' && value.length > 0) return value;
  }
  return null;
}

/** Where a log row keeps the call input: a proposal payload or the MCP tool arguments. */
function payloadSources(
  row: AgentActionLogResponseDto,
  proposalPayload: unknown,
): unknown[] {
  const input = isPlainRecord(row.inputSummary) ? row.inputSummary : {};
  const result = isPlainRecord(row.resultSummary) ? row.resultSummary : {};
  return [input.payload, input.args, result.payload, proposalPayload];
}

/** The record ids a log row points at; nothing is read from the database here. */
export function readActionSubjectIds(
  row: AgentActionLogResponseDto,
  proposalPayload: unknown,
): SubjectIds {
  const sources = payloadSources(row, proposalPayload);
  const first = (keys: readonly string[]) =>
    sources.map((source) => readString(source, keys)).find(Boolean) ?? null;
  const ids: SubjectIds = {
    orderId: first(WORKSHOP_ORDER_ID_KEYS),
    customerId: first(['customer_id']),
    vehicleId: first(['vehicle_id']),
  };
  const entityKey = row.entityType ? ENTITY_ID_KEY[row.entityType] : undefined;
  if (entityKey && row.entityId) ids[entityKey] ??= row.entityId;
  const createdKey = CREATED_ID_KEY[row.actionType];
  if (createdKey) {
    ids[createdKey] ??= readString(row.resultSummary, ['entityId']);
  }
  return ids;
}

/** An order names its customer and vehicle when the row itself does not. */
function fillFromOrder(
  ids: SubjectIds,
  orders: Map<string, OrderRecord>,
): void {
  const order = ids.orderId ? orders.get(ids.orderId) : undefined;
  if (!order) return;
  ids.customerId ??= order.customer_id;
  ids.vehicleId ??= order.vehicle_id;
}

const idsOf = (subjects: SubjectIds[], key: keyof SubjectIds): string[] => [
  ...new Set(subjects.flatMap((ids) => ids[key] ?? [])),
];

function ref(
  id: string | null,
  labels: Map<string, string>,
): AgentActionSubjectRefDto | null {
  const label = id ? labels.get(id) : undefined;
  return id && label ? { id, label } : null;
}

const orderLabels = (orders: Map<string, OrderRecord>): Map<string, string> =>
  new Map([...orders].map(([id, order]) => [id, order.order_number.trim()]));

function toSubject(
  ids: SubjectIds,
  labels: Record<'orders' | 'customers' | 'vehicles', Map<string, string>>,
): AgentActionSubjectDto | null {
  const subject: AgentActionSubjectDto = {
    order: ref(ids.orderId, labels.orders),
    customer: ref(ids.customerId, labels.customers),
    vehicle: ref(ids.vehicleId, labels.vehicles),
  };
  return Object.values(subject).some(Boolean) ? subject : null;
}

/**
 * Names the order, customer or vehicle of each activity row. Every lookup is
 * scoped to the tenant (orders also to the caller's authorized sites); unknown
 * or foreign ids resolve to nothing.
 */
@Injectable()
export class AgentActionLogSubjectService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
  ) {}

  async attach(
    rows: AgentActionLogResponseDto[],
  ): Promise<AgentActionLogResponseDto[]> {
    if (rows.length === 0) return rows;
    const tenantId = await this.tenantContext.getTenantId();
    const payloads = await this.loadProposalPayloads(tenantId, rows);
    const subjects = rows.map((row) =>
      readActionSubjectIds(row, payloads.get(row.traceId)),
    );
    const orders = await this.loadOrders(tenantId, idsOf(subjects, 'orderId'));
    for (const ids of subjects) fillFromOrder(ids, orders);
    const [customers, vehicles] = await Promise.all([
      this.loadCustomerLabels(tenantId, idsOf(subjects, 'customerId')),
      this.loadVehicleLabels(tenantId, idsOf(subjects, 'vehicleId')),
    ]);
    const labels = { orders: orderLabels(orders), customers, vehicles };
    return rows.map((row, index) => ({
      ...row,
      subject: toSubject(subjects[index], labels),
    }));
  }

  /** Decision rows carry only the proposal id, so the payload comes from the proposal of the same trace. */
  private async loadProposalPayloads(
    tenantId: string,
    rows: AgentActionLogResponseDto[],
  ): Promise<Map<string, unknown>> {
    const proposals = await this.prisma.agentProposal.findMany({
      where: {
        tenant_id: tenantId,
        trace_id: { in: [...new Set(rows.map((row) => row.traceId))] },
      },
      select: { trace_id: true, payload_json: true },
    });
    return new Map(
      proposals.map((proposal) => [proposal.trace_id, proposal.payload_json]),
    );
  }

  private async loadOrders(
    tenantId: string,
    ids: string[],
  ): Promise<Map<string, OrderRecord>> {
    if (ids.length === 0) return new Map();
    const siteIds = await this.siteContext.listAuthorizedSiteIds();
    const orders = await this.prisma.workshopOrder.findMany({
      where: {
        tenant_id: tenantId,
        id: { in: ids },
        site_id: { in: [...siteIds] },
      },
      select: {
        id: true,
        order_number: true,
        customer_id: true,
        vehicle_id: true,
      },
    });
    return new Map(orders.map((order) => [order.id, order]));
  }

  private async loadCustomerLabels(
    tenantId: string,
    ids: string[],
  ): Promise<Map<string, string>> {
    if (ids.length === 0) return new Map();
    const customers = await this.prisma.customer.findMany({
      where: { tenant_id: tenantId, id: { in: ids } },
      select: {
        id: true,
        type: true,
        company_name: true,
        first_name: true,
        last_name: true,
      },
    });
    return new Map(
      customers.flatMap((customer) => {
        const label = formatCustomerName(customer);
        return label ? [[customer.id, label] as const] : [];
      }),
    );
  }

  private async loadVehicleLabels(
    tenantId: string,
    ids: string[],
  ): Promise<Map<string, string>> {
    if (ids.length === 0) return new Map();
    const vehicles = await this.prisma.vehicle.findMany({
      where: { tenant_id: tenantId, id: { in: ids } },
      select: { id: true, plate: true, make: true, model: true },
    });
    return new Map(
      vehicles.map((vehicle) => [
        vehicle.id,
        [`${vehicle.make} ${vehicle.model}`.trim(), vehicle.plate?.trim()]
          .filter(Boolean)
          .join(' · '),
      ]),
    );
  }
}
