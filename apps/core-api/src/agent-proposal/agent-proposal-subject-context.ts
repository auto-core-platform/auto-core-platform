import {
  InvoiceStatus,
  type AgentProposal,
  type CustomerType,
  type Prisma,
} from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';
import { formatCustomerName } from './agent-proposal-order-summary.js';
import {
  isPlainRecord,
  resolveWorkshopOrderId,
} from './agent-proposal-payload.js';
import type {
  AgentProposalSubjectContextDto,
  AgentProposalSubjectRefDto,
} from './dto/agent-proposal.dto.js';

type ProposalSource = Pick<
  AgentProposal,
  'id' | 'action_type' | 'payload_json' | 'status'
>;

type SubjectRefs = {
  customerId: string | null;
  holderId: string | null;
  vehicleId: string | null;
  orderId: string | null;
  invoiceId: string | null;
  /** `invoice.finalize`: the order whose draft invoice the card links to. */
  draftInvoiceOrderId: string | null;
  bayId: string | null;
  changedCustomerFields: string[];
};

const ADDRESS_KEYS = ['street', 'zip', 'city', 'country'] as const;

function readString(
  record: Record<string, unknown> | null,
  keys: readonly string[],
): string | null {
  if (!record) return null;
  for (const key of keys) {
    const value = record[key];
    if (typeof value === 'string' && value.length > 0) return value;
  }
  return null;
}

function readSection(
  payload: Record<string, unknown>,
): Record<string, unknown> | null {
  const section = payload.changes ?? payload.fields;
  return isPlainRecord(section) ? section : null;
}

/** Flat names of the customer fields a `customer.update` payload touches. */
function changedCustomerFields(section: Record<string, unknown> | null) {
  if (!section) return [];
  const fields = Object.keys(section).filter(
    (key) => key !== 'address' && section[key] !== undefined,
  );
  const address = section.address;
  if (isPlainRecord(address)) {
    for (const key of ADDRESS_KEYS) {
      if (address[key] !== undefined) fields.push(`address.${key}`);
    }
  }
  return fields;
}

/** The record ids a payload points at; nothing is read from the database here. */
export function readSubjectRefs(
  actionType: string,
  payload: Record<string, unknown>,
): SubjectRefs {
  const section = readSection(payload);
  return {
    customerId: readString(payload, ['customer_id']),
    holderId: readString(section, ['owner_customer_id']),
    vehicleId: readString(payload, ['vehicle_id']),
    // Orders the card already summarizes (workshop_order_summary) are not looked up twice.
    orderId:
      resolveWorkshopOrderId(actionType, payload) === null
        ? readString(payload, ['workshop_order_id', 'order_id'])
        : null,
    invoiceId: readString(payload, ['invoice_id']),
    draftInvoiceOrderId:
      actionType === 'invoice.finalize' && !readString(payload, ['invoice_id'])
        ? readString(payload, ['workshop_order_id'])
        : null,
    bayId: readString(payload, ['bay_id']),
    changedCustomerFields:
      actionType === 'customer.update' ? changedCustomerFields(section) : [],
  };
}

const idsOf = (refs: SubjectRefs[], key: keyof SubjectRefs): string[] => [
  ...new Set(
    refs.flatMap((ref) => {
      const value = ref[key];
      return typeof value === 'string' ? [value] : [];
    }),
  ),
];

type CustomerRow = {
  id: string;
  type: CustomerType;
  company_name: string | null;
  first_name: string;
  last_name: string;
  email: string | null;
  phone: string | null;
  address_street: string | null;
  address_zip: string | null;
  address_city: string | null;
  address_country: string | null;
};

function currentCustomerValue(row: CustomerRow, field: string): string | null {
  const values: Record<string, string | null> = {
    first_name: row.first_name,
    last_name: row.last_name,
    company_name: row.company_name,
    email: row.email,
    phone: row.phone,
    'address.street': row.address_street,
    'address.zip': row.address_zip,
    'address.city': row.address_city,
    'address.country': row.address_country,
  };
  return values[field] ?? null;
}

type Lookups = {
  customers: Map<string, CustomerRow>;
  vehicles: Map<string, string>;
  orders: Map<string, string>;
  invoices: Map<string, string>;
  draftInvoices: Map<string, AgentProposalSubjectRefDto>;
  bays: Map<string, string>;
};

function ref(
  id: string | null,
  labels: Map<string, string>,
): AgentProposalSubjectRefDto | null {
  const label = id ? labels.get(id) : undefined;
  return id && label ? { id, label } : null;
}

function customerRef(
  id: string | null,
  customers: Map<string, CustomerRow>,
): AgentProposalSubjectRefDto | null {
  const row = id ? customers.get(id) : undefined;
  const label = row ? formatCustomerName(row) : null;
  return id && label ? { id, label } : null;
}

/** Current values of the customer fields a `customer.update` proposal changes. */
function currentCustomerValues(
  refs: SubjectRefs,
  customers: Map<string, CustomerRow>,
): Record<string, string | null> | null {
  const row = refs.customerId ? customers.get(refs.customerId) : undefined;
  if (!row || refs.changedCustomerFields.length === 0) return null;
  return Object.fromEntries(
    refs.changedCustomerFields.map((field) => [
      field,
      currentCustomerValue(row, field),
    ]),
  );
}

function buildContext(
  refs: SubjectRefs,
  lookups: Lookups,
): AgentProposalSubjectContextDto | null {
  const context: AgentProposalSubjectContextDto = {
    customer: customerRef(refs.customerId, lookups.customers),
    holder: customerRef(refs.holderId, lookups.customers),
    vehicle: ref(refs.vehicleId, lookups.vehicles),
    order: ref(refs.orderId, lookups.orders),
    invoice:
      ref(refs.invoiceId, lookups.invoices) ??
      lookups.draftInvoices.get(refs.draftInvoiceOrderId ?? '') ??
      null,
    bay_name: refs.bayId ? (lookups.bays.get(refs.bayId) ?? null) : null,
    customer_current: currentCustomerValues(refs, lookups.customers),
  };
  const resolved = Object.values(context).some((value) => value !== null);
  return resolved ? context : null;
}

const CUSTOMER_SELECT = {
  id: true,
  type: true,
  company_name: true,
  first_name: true,
  last_name: true,
  email: true,
  phone: true,
  address_street: true,
  address_zip: true,
  address_city: true,
  address_country: true,
} satisfies Prisma.CustomerSelect;

/**
 * The draft invoice of each order. Orders with several drafts (split billing)
 * get none, so the card links to the order instead of guessing.
 */
async function loadDraftInvoices(
  prisma: PrismaService,
  tenantId: string,
  orderIds: string[],
): Promise<Map<string, AgentProposalSubjectRefDto>> {
  if (orderIds.length === 0) return new Map();
  const drafts = await prisma.invoice.findMany({
    where: {
      tenant_id: tenantId,
      workshop_order_id: { in: orderIds },
      status: InvoiceStatus.DRAFT,
    },
    select: { id: true, draft_number: true, workshop_order_id: true },
  });
  return new Map(
    drafts
      .filter(
        (draft) =>
          drafts.filter(
            (other) => other.workshop_order_id === draft.workshop_order_id,
          ).length === 1,
      )
      .map((draft) => [
        draft.workshop_order_id!,
        { id: draft.id, label: draft.draft_number },
      ]),
  );
}

async function loadLookups(
  prisma: PrismaService,
  tenantId: string,
  siteIds: readonly string[],
  refs: SubjectRefs[],
): Promise<Lookups> {
  const customerIds = [
    ...new Set([...idsOf(refs, 'customerId'), ...idsOf(refs, 'holderId')]),
  ];
  const vehicleIds = idsOf(refs, 'vehicleId');
  const orderIds = idsOf(refs, 'orderId');
  const invoiceIds = idsOf(refs, 'invoiceId');
  const bayIds = idsOf(refs, 'bayId');
  const inTenant = <T extends string[]>(ids: T) => ({
    tenant_id: tenantId,
    id: { in: ids },
  });
  const [customers, vehicles, orders, invoices, bays, draftInvoices] =
    await Promise.all([
      customerIds.length
        ? prisma.customer.findMany({
            where: inTenant(customerIds),
            select: CUSTOMER_SELECT,
          })
        : [],
      vehicleIds.length
        ? prisma.vehicle.findMany({
            where: inTenant(vehicleIds),
            select: { id: true, plate: true, make: true, model: true },
          })
        : [],
      orderIds.length && siteIds.length
        ? prisma.workshopOrder.findMany({
            where: { ...inTenant(orderIds), site_id: { in: [...siteIds] } },
            select: { id: true, order_number: true },
          })
        : [],
      invoiceIds.length
        ? prisma.invoice.findMany({
            where: inTenant(invoiceIds),
            select: { id: true, invoice_number: true, draft_number: true },
          })
        : [],
      bayIds.length
        ? prisma.bay.findMany({
            where: inTenant(bayIds),
            select: { id: true, name: true },
          })
        : [],
      loadDraftInvoices(prisma, tenantId, idsOf(refs, 'draftInvoiceOrderId')),
    ]);
  return {
    customers: new Map(customers.map((row) => [row.id, row])),
    vehicles: new Map(
      vehicles.map((row) => [
        row.id,
        [`${row.make} ${row.model}`.trim(), row.plate?.trim()]
          .filter(Boolean)
          .join(' · '),
      ]),
    ),
    orders: new Map(orders.map((row) => [row.id, row.order_number.trim()])),
    invoices: new Map(
      invoices.map((row) => [row.id, row.invoice_number ?? row.draft_number]),
    ),
    draftInvoices,
    bays: new Map(bays.map((row) => [row.id, row.name])),
  };
}

/**
 * Current customer values are the "before" of a proposal only while it is
 * pending. After a decision the record holds the approved value (or has moved
 * on), so decided cards get no current values.
 */
function pendingOnly(proposal: ProposalSource, refs: SubjectRefs): SubjectRefs {
  return proposal.status === 'PENDING'
    ? refs
    : { ...refs, changedCustomerFields: [] };
}

/**
 * Readable subjects of proposals (customer, holder, vehicle, order, invoice,
 * bay) so a card names what is approved instead of showing ids. Every lookup
 * is scoped to the tenant (orders also to the caller's authorized sites);
 * unknown or foreign ids resolve to nothing.
 */
export async function loadSubjectContexts(
  prisma: PrismaService,
  tenantId: string,
  siteIds: readonly string[],
  proposals: ReadonlyArray<ProposalSource>,
): Promise<Map<string, AgentProposalSubjectContextDto>> {
  const result = new Map<string, AgentProposalSubjectContextDto>();
  const refsByProposal = proposals.map((proposal) => ({
    proposal,
    refs: pendingOnly(
      proposal,
      readSubjectRefs(
        proposal.action_type,
        isPlainRecord(proposal.payload_json) ? proposal.payload_json : {},
      ),
    ),
  }));
  const lookups = await loadLookups(
    prisma,
    tenantId,
    siteIds,
    refsByProposal.map((entry) => entry.refs),
  );
  for (const { proposal, refs } of refsByProposal) {
    const context = buildContext(refs, lookups);
    if (context) result.set(proposal.id, context);
  }
  return result;
}
