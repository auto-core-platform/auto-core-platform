import type { PrismaService } from '../../prisma/prisma.service.js';
import { isBlockActive } from '../dunning/proposal/dunning-proposal.rules.js';
import type { ReceivablesFilter } from './receivables-filter.js';

/** Ids per `in` list, well below the bind-parameter limit. */
const ID_CHUNK = 1000;

/** AUT-1085: where an invoice stands in dunning; the block of the customer counts for every invoice. */
export type DunningMark = { level: number; blocked: boolean };

export type DunningSubject = { id: string; customerId: string };

const chunks = <T>(values: readonly T[]): T[][] =>
  Array.from({ length: Math.ceil(values.length / ID_CHUNK) }, (_, index) =>
    values.slice(index * ID_CHUNK, (index + 1) * ID_CHUNK),
  );

export async function isDunningEnabled(
  prisma: PrismaService,
  tenantId: string,
): Promise<boolean> {
  const settings = await prisma.financeSettings.findFirst({
    where: { tenant_id: tenantId },
    select: { dunning_enabled: true },
  });
  return settings?.dunning_enabled === true;
}

async function invoiceStates(
  prisma: PrismaService,
  tenantId: string,
  invoiceIds: readonly string[],
) {
  const rows = await Promise.all(
    chunks(invoiceIds).map((ids) =>
      prisma.invoiceDunningState.findMany({
        where: { tenant_id: tenantId, invoice_id: { in: ids } },
      }),
    ),
  );
  return new Map(rows.flat().map((row) => [row.invoice_id, row]));
}

async function blockedCustomers(
  prisma: PrismaService,
  tenantId: string,
  customerIds: readonly string[],
  today: string,
): Promise<Set<string>> {
  const rows = await Promise.all(
    chunks(customerIds).map((ids) =>
      prisma.customerDunningBlock.findMany({
        where: { tenant_id: tenantId, customer_id: { in: ids } },
      }),
    ),
  );
  return new Set(
    rows
      .flat()
      .filter((row) => isBlockActive(true, row.block_until, today))
      .map((row) => row.customer_id),
  );
}

export async function loadDunningMarks(
  prisma: PrismaService,
  tenantId: string,
  subjects: readonly DunningSubject[],
  today: string,
): Promise<Map<string, DunningMark>> {
  const [states, customers] = await Promise.all([
    invoiceStates(
      prisma,
      tenantId,
      subjects.map((subject) => subject.id),
    ),
    blockedCustomers(
      prisma,
      tenantId,
      [...new Set(subjects.map((subject) => subject.customerId))],
      today,
    ),
  ]);
  return new Map(
    subjects.map((subject) => {
      const state = states.get(subject.id);
      const blocked =
        customers.has(subject.customerId) ||
        (state !== undefined &&
          isBlockActive(state.blocked, state.block_until, today));
      return [subject.id, { level: state?.current_level ?? 0, blocked }];
    }),
  );
}

export const hasDunningFilter = (filter: ReceivablesFilter): boolean =>
  filter.dunningLevel !== undefined || filter.dunningBlocked === true;

/** Narrows the balances to the dunning filter; untouched without one. */
export async function filterByDunning<T extends DunningSubject>(
  prisma: PrismaService,
  tenantId: string,
  balances: T[],
  filter: ReceivablesFilter,
  today: string,
): Promise<T[]> {
  if (!hasDunningFilter(filter)) return balances;
  const marks = await loadDunningMarks(prisma, tenantId, balances, today);
  return balances.filter((balance) => {
    const mark = marks.get(balance.id)!;
    const levelMatches =
      filter.dunningLevel === undefined || mark.level === filter.dunningLevel;
    return levelMatches && (filter.dunningBlocked !== true || mark.blocked);
  });
}
