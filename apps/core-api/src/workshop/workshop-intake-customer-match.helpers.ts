import type { Prisma } from '@prisma/client';
import { buildPhoneCandidateWhere } from '../customer/customer-duplicate-check.where.js';
import {
  buildNameVariants,
  isSameCustomerName,
  normalizeMatchPhone,
} from '../customer/customer-match.util.js';
import type { PrismaService } from '../prisma/prisma.service.js';

const PROBE_LIMIT = 50;

export interface IntakeCustomerMatch {
  id: string;
  type?: string | null;
  first_name: string;
  last_name: string;
  company_name: string | null;
  phone: string | null;
}

const MATCH_SELECT = {
  id: true,
  type: true,
  first_name: true,
  last_name: true,
  company_name: true,
  phone: true,
} as const;

/**
 * How a conflict names a customer: a business customer as "Firma (Ansprechperson)", as in the intake dialog
 * (AUT-3687); everyone else by the person name.
 */
export function intakeCustomerName(customer: {
  type?: string | null;
  first_name: string;
  last_name: string;
  company_name: string | null;
}): string {
  const person = `${customer.first_name} ${customer.last_name}`.trim();
  const company = customer.company_name ?? '';
  if (customer.type !== 'COMPANY' || !company) {
    return person || company;
  }
  return person && person !== company ? `${company} (${person})` : company;
}

interface MatchProbe {
  firstName?: string;
  lastName?: string;
  phone?: string;
}

async function findPhoneMatch(
  prisma: PrismaService | Prisma.TransactionClient,
  tenantId: string,
  phone: string | undefined,
): Promise<IntakeCustomerMatch | null> {
  const where = buildPhoneCandidateWhere(tenantId, phone);
  if (!where) {
    return null;
  }
  const rows = await prisma.customer.findMany({
    where,
    take: PROBE_LIMIT,
    orderBy: { createdAt: 'asc' },
    select: MATCH_SELECT,
  });
  const national = normalizeMatchPhone(phone);
  return (
    rows.find((row) => normalizeMatchPhone(row.phone) === national) ?? null
  );
}

async function findNameMatch(
  prisma: PrismaService | Prisma.TransactionClient,
  tenantId: string,
  probe: MatchProbe,
): Promise<IntakeCustomerMatch | null> {
  const first = buildNameVariants(probe.firstName);
  const last = buildNameVariants(probe.lastName);
  if (first.length === 0 || last.length === 0) {
    return null;
  }
  const rows = await prisma.customer.findMany({
    where: {
      tenant_id: tenantId,
      first_name: { in: first, mode: 'insensitive' },
      last_name: { in: last, mode: 'insensitive' },
    },
    take: PROBE_LIMIT,
    orderBy: { createdAt: 'asc' },
    select: MATCH_SELECT,
  });
  return (
    rows.find((row) =>
      isSameCustomerName(
        row.first_name,
        row.last_name,
        probe.firstName,
        probe.lastName,
      ),
    ) ?? null
  );
}

/**
 * The tenant customer a quick registration may already exist as (AUT-1945):
 * the same phone number in any spelling (+43 664… / 0664…) wins, then the same name.
 */
export async function findIntakeCustomerMatch(
  prisma: PrismaService | Prisma.TransactionClient,
  tenantId: string,
  probe: MatchProbe,
): Promise<IntakeCustomerMatch | null> {
  return (
    (await findPhoneMatch(prisma, tenantId, probe.phone)) ??
    (await findNameMatch(prisma, tenantId, probe))
  );
}
