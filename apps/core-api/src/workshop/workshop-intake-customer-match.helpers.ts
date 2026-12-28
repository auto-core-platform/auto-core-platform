import type { Prisma } from '@prisma/client';
import {
  buildPhoneCandidateWhere,
  buildVatIdCandidateWhere,
} from '../customer/customer-duplicate-check.where.js';
import {
  buildNameVariants,
  foldMatchName,
  isSameCustomerName,
  normalizeMatchPhone,
  normalizeMatchVatId,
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
  customerType?: string;
  companyName?: string;
  vatId?: string;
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

async function findVatIdMatch(
  prisma: PrismaService | Prisma.TransactionClient,
  tenantId: string,
  vatId: string | undefined,
): Promise<IntakeCustomerMatch | null> {
  const where = buildVatIdCandidateWhere(tenantId, vatId);
  if (!where) {
    return null;
  }
  const rows = await prisma.customer.findMany({
    where,
    take: PROBE_LIMIT,
    orderBy: { createdAt: 'asc' },
    select: { ...MATCH_SELECT, vat_id: true },
  });
  const normalized = normalizeMatchVatId(vatId);
  return (
    rows.find((row) => normalizeMatchVatId(row.vat_id) === normalized) ?? null
  );
}

async function findCompanyNameMatch(
  prisma: PrismaService | Prisma.TransactionClient,
  tenantId: string,
  companyName: string | undefined,
): Promise<IntakeCustomerMatch | null> {
  const variants = buildNameVariants(companyName);
  if (variants.length === 0) {
    return null;
  }
  const rows = await prisma.customer.findMany({
    where: {
      tenant_id: tenantId,
      type: 'COMPANY',
      company_name: { in: variants, mode: 'insensitive' },
    },
    take: PROBE_LIMIT,
    orderBy: { createdAt: 'asc' },
    select: MATCH_SELECT,
  });
  const folded = foldMatchName(companyName);
  return rows.find((row) => foldMatchName(row.company_name) === folded) ?? null;
}

/**
 * The tenant customer a quick registration may already exist as (AUT-1945):
 * the same phone number in any spelling (+43 664… / 0664…) wins, then the same name.
 * A company (AUT-3925) is matched by UID, then company name, then phone; its contact person does not identify it.
 */
export async function findIntakeCustomerMatch(
  prisma: PrismaService | Prisma.TransactionClient,
  tenantId: string,
  probe: MatchProbe,
): Promise<IntakeCustomerMatch | null> {
  if (probe.customerType === 'COMPANY') {
    return (
      (await findVatIdMatch(prisma, tenantId, probe.vatId)) ??
      (await findCompanyNameMatch(prisma, tenantId, probe.companyName)) ??
      (await findPhoneMatch(prisma, tenantId, probe.phone))
    );
  }
  return (
    (await findPhoneMatch(prisma, tenantId, probe.phone)) ??
    (await findNameMatch(prisma, tenantId, probe))
  );
}
