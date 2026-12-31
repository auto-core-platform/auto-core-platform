import { InvoiceStatus, Prisma } from '@prisma/client';
import { invoiceBalanceSelect } from '../../receivables/invoice-balance.js';
import { viennaMidnightUtc } from '../../receivables/receivables-items.js';
import { DEFAULT_DUNNING_LEVELS } from '../dunning.constants.js';
import type {
  ProposalContext,
  ProposalInvoiceRow,
} from './dunning-proposal.build.js';
import type { ProposalLevelConfig } from './dunning-proposal.rules.js';

export const OPEN_CAPABLE = [InvoiceStatus.ISSUED, InvoiceStatus.FINALIZED];

/** Level settings including what a notice prints (new deadline, text). */
export type DunningLevelConfig = ProposalLevelConfig & {
  payment_deadline_days: number;
  text_de: string;
  text_en: string;
};

export type DunningContext = Omit<ProposalContext, 'levels' | 'countryIso'> & {
  levels: readonly DunningLevelConfig[];
};

function defaultLevelConfigs(): DunningLevelConfig[] {
  return DEFAULT_DUNNING_LEVELS.map((entry) => ({
    ...entry,
    min_amount: new Prisma.Decimal(0),
    fee_amount_private: null,
    postage_amount_private: null,
    consumer_fee_agb_confirmed: false,
  }));
}

export async function loadDunningContext(
  db: Prisma.TransactionClient,
  tenantId: string,
  today: string,
): Promise<DunningContext> {
  const [settings, levels] = await Promise.all([
    db.financeSettings.findFirst({
      where: { tenant_id: tenantId },
      select: { dunning_b2b_flat_fee_enabled: true },
    }),
    db.dunningLevel.findMany({
      where: { tenant_id: tenantId },
      orderBy: { level: 'asc' },
    }),
  ]);
  return {
    today,
    // No saved levels yet: the defaults the settings screen would seed (nothing is written here).
    levels: levels.length > 0 ? levels : defaultLevelConfigs(),
    flatFeeEnabled: settings?.dunning_b2b_flat_fee_enabled ?? true,
  };
}

export function proposalRowSelect(tenantId: string) {
  const balance = invoiceBalanceSelect(tenantId);
  return {
    id: true,
    invoice_number: true,
    customer_id: true,
    date_day: true,
    due_date: true,
    currency: true,
    customer: {
      select: {
        type: true,
        dunning_block: { select: { block_until: true } },
      },
    },
    dunning_state: {
      select: { current_level: true, blocked: true, block_until: true },
    },
    // AUT-1083: earlier notices that are not cancelled decide whether a further level may follow.
    dunningPositions: {
      where: { tenant_id: tenantId, notice: { cancelled_at: null } },
      select: {
        level: true,
        holds_b2b_flat_fee: true,
        notice: { select: { sent_at: true, snapshot: true } },
      },
    },
    ...invoiceBalanceSelect(tenantId),
    // AUT-4600: the part of a bank that agreed to pay is not the customer's to be dunned for.
    payments: {
      ...balance.payments,
      select: { ...balance.payments.select, from_financer: true },
    },
    vehicle_sale: {
      select: {
        financing: {
          select: { kind: true, state: true, financed_amount: true },
        },
      },
    },
  } satisfies Prisma.InvoiceSelect;
}

/** Open-capable invoices of the legal entity due before the reference day; bank follow-ups are filtered in the query. */
export function loadCandidateRows(
  db: Prisma.TransactionClient,
  scope: {
    tenantId: string;
    legalEntityId: string;
    today: string;
    siteIds?: readonly string[];
    invoiceIds?: readonly string[];
  },
): Promise<ProposalInvoiceRow[]> {
  const { tenantId, legalEntityId, today, siteIds, invoiceIds } = scope;
  return db.invoice.findMany({
    where: {
      tenant_id: tenantId,
      legal_entity_id: legalEntityId,
      ...(siteIds ? { site_id: { in: [...siteIds] } } : {}),
      ...(invoiceIds ? { id: { in: [...invoiceIds] } } : {}),
      status: { in: OPEN_CAPABLE },
      // AUT-3368: the walk-in customer is never dunned; there is nobody to write to.
      customer: { is_walk_in: false },
      due_date: { lt: viennaMidnightUtc(today) },
      payments: {
        none: {
          tenant_id: tenantId,
          bank_transaction: { has_open_remainder: true },
        },
      },
    },
    select: proposalRowSelect(tenantId),
    orderBy: { id: 'asc' },
  });
}
