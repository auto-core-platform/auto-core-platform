import { ConflictException } from '@nestjs/common';
import {
  CostBearer,
  Prisma,
  VehiclePartyRole,
  WarrantyApprovalStatus,
} from '@prisma/client';
import {
  toIsoDate,
  validRateSelect,
} from '../labor/labor-price-group-rate.helpers.js';
import {
  laborRateOf,
  mostExactPayerRows,
  payerRowSelect,
  pickCostBearerPayer,
  type LinePayerChoice,
  type PayerRow,
} from './invoice-split.helpers.js';
import { plannedLinesOf } from '../warranty-claim/warranty-approval.mapper.js';

/** AUT-4587: the cost bearers that have a payer of their own. */
export const PAID_BY_THIRD_PARTY: CostBearer[] = [
  CostBearer.WARRANTY,
  CostBearer.GOODWILL,
];

/**
 * The order lines whose shares a manufacturer approval decides: those of the requested tasks that were not
 * left out of an approved request (AUT-4582). Applying the shares writes the cost bearer on such a line.
 */
export async function approvedLineIds(
  tx: Prisma.TransactionClient,
  tenantId: string,
  orderId: string,
  tasks: Array<{ id: string; line_items?: Array<{ id: string }> }>,
): Promise<Set<string>> {
  const requests = await tx.warrantyApprovalRequest.findMany({
    where: {
      tenant_id: tenantId,
      workshop_order_id: orderId,
      status: {
        in: [
          WarrantyApprovalStatus.APPROVED,
          WarrantyApprovalStatus.APPROVED_IN_PART,
        ],
      },
    },
    select: { planned_lines: true, excluded_line_ids: true },
  });
  return new Set(
    requests.flatMap((request) => {
      const taskIds = new Set(plannedLinesOf(request).map((l) => l.taskId));
      const excluded = new Set(request.excluded_line_ids);
      return tasks
        .filter((task) => taskIds.has(task.id))
        .flatMap((task) => (task.line_items ?? []).map((line) => line.id))
        .filter((id) => !excluded.has(id));
    }),
  );
}

/**
 * Work the manufacturer pays whatever warranty runs on the vehicle: recall work (AUT-4590) and lines that
 * carry an approved share. The payer is proposed from the settings for it.
 */
export function paidFromSettings(
  task: { from_recall?: boolean },
  line: { id?: string; cost_bearer?: CostBearer | null },
  approved: Set<string>,
): boolean {
  return (
    task.from_recall === true ||
    (!!line.cost_bearer && !!line.id && approved.has(line.id))
  );
}

export interface PayerScope {
  tenantId: string;
  siteId: string;
  vehicleId: string | null;
  brandId: number | null;
}

export type PayerProposalSource = 'VEHICLE_WARRANTY' | 'SETTING';

export interface PayerProposal {
  payerCustomerId: string;
  laborHourlyRate: Prisma.Decimal | null;
  source: PayerProposalSource;
}

type BearerRow = PayerRow & { cost_bearer: CostBearer };

/** The warranty parties of a vehicle that run today (half-open validity). */
export function runningWarrantyWhere() {
  const today = new Date(`${toIsoDate(new Date())}T00:00:00.000Z`);
  return {
    role: VehiclePartyRole.WARRANTY_PROVIDER,
    AND: [
      { OR: [{ valid_from: null }, { valid_from: { lte: today } }] },
      { OR: [{ valid_to: null }, { valid_to: { gt: today } }] },
    ],
  };
}

/** Customers of the warranties that run on the vehicle. */
async function runningWarrantyProviders(
  tx: Prisma.TransactionClient,
  scope: PayerScope,
): Promise<string[]> {
  if (!scope.vehicleId) return [];
  const parties = await tx.vehicleParty.findMany({
    where: {
      tenant_id: scope.tenantId,
      vehicle_id: scope.vehicleId,
      ...runningWarrantyWhere(),
    },
    select: { customer_id: true },
  });
  return [...new Set(parties.map((party) => party.customer_id))];
}

/** What the price group of a payer is read from, as valid today. */
export function customerRateSelect() {
  return {
    labor_price_group: {
      select: {
        hourly_rate: true,
        is_active: true,
        rates: validRateSelect(toIsoDate(new Date())),
      },
    },
  };
}

/** The price group of chosen payers that no setting names: the customer's own. */
async function customerLaborRates(
  tx: Prisma.TransactionClient,
  tenantId: string,
  customerIds: string[],
): Promise<Map<string, Prisma.Decimal | null>> {
  if (customerIds.length === 0) return new Map();
  const customers = await tx.customer.findMany({
    where: { tenant_id: tenantId, id: { in: customerIds } },
    select: { id: true, ...customerRateSelect() },
  });
  return new Map(
    customers.map((row) => [row.id, laborRateOf(row.labor_price_group)]),
  );
}

/** Whose settings and warranties count, for one cost bearer of one order. */
export interface PayerRules {
  /** The settings of the cost bearer. */
  rows: PayerRow[];
  /** Customers of the warranties running on the vehicle. */
  providers: string[];
  brandId: number | null;
  legalEntityId: string | null;
  /** Price group of the customer records, for payers no setting names. */
  ownRates: Map<string, Prisma.Decimal | null>;
}

/** The setting that names this payer gives the price group, else the customer record. */
function payerRate(rules: PayerRules, payerId: string): Prisma.Decimal | null {
  const [named] = mostExactPayerRows(
    rules.rows.filter((row) => row.payer_customer_id === payerId),
    rules.brandId,
    rules.legalEntityId,
  );
  return named
    ? laborRateOf(named.labor_price_group)
    : (rules.ownRates.get(payerId) ?? null);
}

/** The proposal: the running warranty of the vehicle, else the setting. Invoicing and import share it. */
export function proposePayer(
  bearer: CostBearer,
  rules: PayerRules,
): PayerProposal {
  if (rules.providers.length > 1) {
    throw new ConflictException({
      code: 'COST_BEARER_PAYER_AMBIGUOUS',
      message: `Several warranties run on the vehicle: choose the payer for cost bearer ${bearer} on the task.`,
    });
  }
  const [provider] = rules.providers;
  if (provider) {
    return {
      payerCustomerId: provider,
      laborHourlyRate: payerRate(rules, provider),
      source: 'VEHICLE_WARRANTY',
    };
  }
  return {
    ...pickCostBearerPayer(
      rules.rows,
      bearer,
      rules.brandId,
      rules.legalEntityId,
    ),
    source: 'SETTING',
  };
}

/**
 * AUT-4587: who pays warranty and goodwill work of one order. Proposal: the running warranty of the
 * vehicle, else the setting (company and brand, brand, company, general). Work `paidFromSettings` skips
 * the vehicle warranty. A payer chosen on the task wins over the proposal; the labor price group follows
 * whoever pays.
 */
export async function loadPayerBook(
  tx: Prisma.TransactionClient,
  scope: PayerScope,
  chosenPayerIds: string[] = [],
) {
  const [site, rows, providers] = await Promise.all([
    tx.site.findFirst({
      where: { id: scope.siteId, tenant_id: scope.tenantId },
      select: { legal_entity_id: true },
    }),
    tx.costBearerPayer.findMany({
      where: {
        tenant_id: scope.tenantId,
        cost_bearer: { in: PAID_BY_THIRD_PARTY },
      },
      select: { cost_bearer: true, ...payerRowSelect() },
    }) as Promise<BearerRow[]>,
    runningWarrantyProviders(tx, scope),
  ]);
  const legalEntityId = site?.legal_entity_id ?? null;
  const ownRates = await customerLaborRates(tx, scope.tenantId, [
    ...new Set([...chosenPayerIds, ...providers]),
  ]);
  const rulesOf = (bearer: CostBearer): PayerRules => ({
    rows: rows.filter((row) => row.cost_bearer === bearer),
    providers,
    brandId: scope.brandId,
    legalEntityId,
    ownRates,
  });
  const propose = (bearer: CostBearer, fromSettings = false) => {
    const rules = rulesOf(bearer);
    return proposePayer(
      bearer,
      fromSettings ? { ...rules, providers: [] } : rules,
    );
  };

  const resolve = (
    bearer: CostBearer,
    chosenPayerId: string | null,
    fromSettings = false,
  ): LinePayerChoice => {
    if (chosenPayerId) {
      return {
        payerCustomerId: chosenPayerId,
        laborHourlyRate: payerRate(rulesOf(bearer), chosenPayerId),
        chosen: true,
      };
    }
    try {
      const { payerCustomerId, laborHourlyRate } = propose(
        bearer,
        fromSettings,
      );
      return { payerCustomerId, laborHourlyRate, chosen: false };
    } catch (error) {
      if (!(error instanceof ConflictException)) throw error;
      return {
        payerCustomerId: null,
        laborHourlyRate: null,
        chosen: false,
        error,
      };
    }
  };

  return { propose, resolve };
}
