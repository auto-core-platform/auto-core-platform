import type { PrismaService } from '../prisma/prisma.service.js';
import { findDuplicateCandidates } from './customer-duplicate-check.js';
import {
  CUSTOMER_MATCH_REASONS,
  type CustomerMatchReason,
} from './customer-match.util.js';
import { findStoredPhone } from './customer-phones.js';
import type {
  CustomerDuplicateCheckQueryDto,
  CustomerDuplicateCheckResponseDto,
  CustomerDuplicateDto,
} from './dto/customer-duplicate-check.dto.js';

const WARNING_REASONS = new Set<CustomerMatchReason>([
  CUSTOMER_MATCH_REASONS.email,
  CUSTOMER_MATCH_REASONS.phone,
  CUSTOMER_MATCH_REASONS.vatId,
]);
const MAX_HITS = 3;

/**
 * The tenant customers the dialog warns about before it creates a new one
 * (AUT-2822): same phone number, UID or e-mail (AUT-4311), through the shared
 * matcher. `exclude_id` leaves out the customer being edited.
 */
export async function lookupCustomerDuplicates(
  prisma: PrismaService,
  tenantId: string,
  probe: CustomerDuplicateCheckQueryDto,
): Promise<CustomerDuplicateCheckResponseDto> {
  const reasons = new Map<string, CustomerDuplicateDto['match_reasons']>();
  for (const candidate of await findDuplicateCandidates(
    prisma,
    tenantId,
    probe,
  )) {
    const matched = candidate.match_reasons.filter((reason) =>
      WARNING_REASONS.has(reason),
    ) as CustomerDuplicateDto['match_reasons'];
    if (matched.length > 0 && candidate.customer_id !== probe.exclude_id) {
      reasons.set(candidate.customer_id, matched);
    }
  }
  if (reasons.size === 0) {
    return { data: [] };
  }
  const rows = await prisma.customer.findMany({
    where: {
      tenant_id: tenantId,
      is_walk_in: false,
      id: { in: [...reasons.keys()] },
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    take: MAX_HITS,
    select: {
      id: true,
      first_name: true,
      last_name: true,
      company_name: true,
      phone: true,
      further_phones: true,
      vat_id: true,
    },
  });
  return {
    data: rows.map((row) => ({
      id: row.id,
      display_name:
        row.company_name?.trim() || `${row.first_name} ${row.last_name}`.trim(),
      phone: findStoredPhone(row, probe.phone) ?? row.phone,
      vat_id: row.vat_id,
      match_reasons: reasons.get(row.id) ?? [],
    })),
  };
}
